import { useState, useEffect } from "react";
import { useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import {
  UserPlus, Users, Check, X, Plus, Search,
  CheckCircle2, ShieldAlert, Loader2, Sparkles, ChevronDown
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import SquadCard from "@/components/SquadCard";

export default function Squads() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [searchParams, setSearchParams] = useSearchParams();
  // State
  const [activeTab, setActiveTab] = useState<"all" | "mine" | "applied">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [managePostId, setManagePostId] = useState<number | null>(null);

  // Form State
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [squadDescription, setSquadDescription] = useState("");
  const [maxMembers, setMaxMembers] = useState(3);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<number | null>(null);

  // Manual project fallback
  const [isManualProject, setIsManualProject] = useState(false);
  const [manualProjectName, setManualProjectName] = useState("");

  const resetFormState = () => {
    setSelectedProjectId("");
    setSquadDescription("");
    setMaxMembers(3);
    setIsDropdownOpen(false);
    setEditingPostId(null);
    setIsManualProject(false);
    setManualProjectName("");
  };

  // Queries
  const { data: boardPosts, isLoading: boardLoading } = trpc.squads.getBoard.useQuery();
  const { data: availableProjects, isLoading: projectsLoading } = trpc.squads.getAvailableProjects.useQuery();

  // Handle URL Parameters
  useEffect(() => {
    const editId = searchParams.get("edit");
    const manageId = searchParams.get("manage");

    if (editId && boardPosts) {
      const post = boardPosts.find(p => p.id === parseInt(editId));
      if (post && post.authorId === user?.id) {
        setEditingPostId(post.id);
        setSelectedProjectId(post.projectId);
        setSquadDescription(post.description || "");
        setMaxMembers(post.maxMembers);
        setIsCreateOpen(true);
      }
      // Clean up param
      searchParams.delete("edit");
      setSearchParams(searchParams);
    } else if (manageId && boardPosts) {
      const post = boardPosts.find(p => p.id === parseInt(manageId));
      if (post && post.authorId === user?.id) {
        setManagePostId(post.id);
      }
      // Clean up param
      searchParams.delete("manage");
      setSearchParams(searchParams);
    }
  }, [searchParams, boardPosts, user?.id, setSearchParams]);

  // Mutations
  const createPostMutation = trpc.squads.createPost.useMutation({
    onSuccess: () => {
      toast.success("Squad post created successfully!");
      setIsCreateOpen(false);
      resetFormState();
      utils.squads.getBoard.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Failed to Create Squad.");
    }
  });

  const updatePostMutation = trpc.squads.updatePost.useMutation({
    onSuccess: () => {
      toast.success("Squad post updated successfully!");
      setIsCreateOpen(false);
      resetFormState();
      utils.squads.getBoard.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Failed to update squad post.");
    }
  });

  // Find selected project details
  const selectedProject = availableProjects?.find((p: any) => p.id === selectedProjectId);

  // Filter posts
  const filteredPosts = boardPosts?.filter((post) => {
    // Tab filtering
    if (activeTab === "mine" && post.authorId !== user?.id) return false;
    if (activeTab === "applied" && !post.currentUserRequestStatus) return false;

    // Search query filtering
    if (searchQuery.trim() !== "") {
      const query = searchQuery.toLowerCase();
      const matchProject = post.projectName.toLowerCase().includes(query);
      const matchAuthor = post.authorLogin.toLowerCase().includes(query);
      const matchDesc = post.description?.toLowerCase().includes(query) || false;
      return matchProject || matchAuthor || matchDesc;
    }

    return true;
  }) || [];

  const handleEditClick = (post: any) => {
    setEditingPostId(post.id);
    setSelectedProjectId(post.projectId);
    setSquadDescription(post.description || "");
    setMaxMembers(post.maxMembers);
    setIsCreateOpen(true);
  };
  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingPostId) {
      updatePostMutation.mutate({
        postId: editingPostId,
        description: squadDescription,
        maxMembers,
      });
      return;
    }

    if (isManualProject) {
      if (!manualProjectName.trim()) {
        toast.error("Please enter a project name.");
        return;
      }
      createPostMutation.mutate({
        projectId: manualProjectName.trim().toLowerCase().replace(/\s+/g, '-'),
        projectName: manualProjectName.trim(),
        description: squadDescription,
        maxMembers,
      });
      return;
    }

    if (!selectedProjectId || !selectedProject) {
      toast.error("Please select a project.");
      return;
    }

    createPostMutation.mutate({
      projectId: selectedProject.id,
      projectName: selectedProject.name,
      description: squadDescription,
      maxMembers,
    });
  };

  const editingPost = editingPostId ? boardPosts?.find(p => p.id === editingPostId) : null;
  const minAllowedMembers = editingPost ? Math.max(2, editingPost.currentMembers) : 2;

  return (
    <div className="min-h-screen py-10 px-4 md:px-8 text-foreground bg-transparent">
      {/* HEADER SECTION */}
      <div className="max-w-7xl mx-auto mb-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="flex items-center px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold tracking-wider bg-red-500/10 border border-red-500/20 text-red-400 shadow-[0_0_10px_-3px_rgba(239,68,68,0.3)]">
              TEAM MATCHMAKING
            </span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-800 dark:text-white flex items-center gap-2">
            <UserPlus className="w-8 h-8 text-red-500" />
            Nexus Squads
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Form groups, find matching team members, and complete curriculum projects together.
          </p>
        </div>

        <button
          onClick={() => {
            resetFormState();
            setIsCreateOpen(true);
          }}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 bg-gradient-to-r from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 text-white shadow-[0_0_20px_rgba(220,38,38,0.3)] hover:shadow-[0_0_30px_rgba(239,68,68,0.5)] hover:-translate-y-0.5"
        >
          <Plus className="w-4 h-4" />
          Create Squad        </button>
      </div>

      {/* FILTER & SEARCH CONTROLS */}
      <div className="max-w-7xl mx-auto mb-8 flex flex-col md:flex-row gap-4 items-center justify-between bg-white/80 dark:bg-slate-900/40 backdrop-blur-md p-4 rounded-2xl border border-slate-200/50 dark:border-white/5 shadow-xl">
        {/* Tabs */}
        <div className="flex bg-slate-100/50 dark:bg-slate-950/50 p-1.5 rounded-xl border border-slate-200/50 dark:border-white/5 w-full md:w-auto">
          {[
            { id: "all", name: "All Squads", count: boardPosts?.length || 0 },
            { id: "mine", name: "My Squads", count: boardPosts?.filter(p => p.authorId === user?.id).length || 0 },
            { id: "applied", name: "Applied", count: boardPosts?.filter(p => p.currentUserRequestStatus).length || 0 },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex-1 md:flex-initial flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-all duration-300 ${activeTab === tab.id
                ? "bg-red-500/10 border border-red-500/20 text-red-400"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              {tab.name}
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeTab === tab.id ? 'bg-red-500/20 text-red-300' : 'bg-slate-200/50 dark:bg-white/5 text-slate-500 dark:text-slate-400'}`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative w-full md:w-72">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
          <input
            type="text"
            placeholder="Search project or author..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-white/50 dark:bg-slate-950/40 rounded-xl border border-slate-200 dark:border-white/10 focus:border-red-500 focus:ring-1 focus:ring-red-500 focus:outline-none text-slate-800 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 transition-all duration-300"
          />
        </div>
      </div>

      {/* SQUAD BOARD GRID */}
      <div className="max-w-7xl mx-auto">
        {boardLoading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <Loader2 className="w-10 h-10 animate-spin text-red-500" />
            <p className="text-sm text-slate-400 font-medium">Scanning Nexus boards...</p>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="text-center py-20 bg-white/60 dark:bg-slate-900/25 backdrop-blur-md rounded-3xl border border-slate-200/50 dark:border-white/5 p-8">
            <Users className="w-12 h-12 mx-auto text-slate-600 mb-4 opacity-40" />
            <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-1">No Squads Found</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              No team match posts fit this filter. Try creating a new squad or adjust your search filter!
            </p>
          </div>
        ) : (
          <motion.div
            layout
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            <AnimatePresence mode="popLayout">
              {filteredPosts.map((post) => (
                <motion.div
                  key={post.id}
                  layout
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.3 }}
                  className="h-full"
                >
                  <SquadCard
                    post={post}
                    currentUserId={user?.id}
                    onEdit={handleEditClick}
                    onManageRequests={setManagePostId}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </div>

      {/* CREATE SQUAD MODAL */}
      <AnimatePresence>
        {isCreateOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setIsCreateOpen(false);
                resetFormState();
              }}
              className="absolute inset-0 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm"
            />

            {/* Modal Body */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white/90 dark:bg-[#0B0D17]/85 backdrop-blur-2xl border border-slate-200 dark:border-white/10 rounded-2xl shadow-2xl p-6 text-slate-800 dark:text-white"
            >
              <button
                onClick={() => {
                  setIsCreateOpen(false);
                  resetFormState();
                }}
                className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-6">
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-xl font-extrabold">
                    {editingPostId ? "Edit Squad Post" : "Create Squad"}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {editingPostId ? "Update your squad matchmaking details." : "List a project to assemble your teammates."}
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateSubmit} className="space-y-5">
                {/* Project Select */}
                <div className={`relative ${isDropdownOpen && !isManualProject ? "z-30" : "z-10"}`}>
                  <label className="text-xs font-bold tracking-widest text-gray-400 uppercase mb-2 block">
                    Active Projects
                  </label>
                  {editingPostId ? (
                    <div className="w-full bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/5 rounded-xl px-4 py-3 text-slate-500 dark:text-slate-400 text-sm font-medium cursor-not-allowed select-none">
                      {boardPosts?.find(p => p.id === editingPostId)?.projectName || "Selected Project"}
                    </div>
                  ) : isManualProject ? (
                    <input
                      type="text"
                      value={manualProjectName}
                      onChange={(e) => setManualProjectName(e.target.value)}
                      placeholder="e.g., ft_transcendence"
                      className="w-full bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-4 py-3 text-slate-800 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all duration-200"
                    />
                  ) : projectsLoading ? (
                    <div className="flex items-center gap-2 p-3 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-slate-500 text-xs">
                      <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                      Loading active projects...
                    </div>
                  ) : availableProjects && availableProjects.length > 0 ? (
                    <>
                      {/* Trigger Button */}
                      <div
                        onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        className="w-full bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-4 py-3 flex items-center justify-between text-slate-800 dark:text-white text-sm transition-all focus:border-red-500 hover:border-red-500/50 cursor-pointer select-none"
                      >
                        <span className={selectedProject ? "text-slate-800 dark:text-white font-medium" : "text-gray-500"}>
                          {selectedProject ? selectedProject.name : "Select a project..."}
                        </span>
                        <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform duration-300 ${isDropdownOpen ? "rotate-180" : ""}`} />
                      </div>

                      {/* Dropdown Options List */}
                      <AnimatePresence>
                        {isDropdownOpen && (
                          <motion.div
                            initial={{ opacity: 0, y: -10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            transition={{ duration: 0.15 }}
                            className="absolute top-full left-0 w-full mt-2 z-[100] bg-white dark:bg-[#0d1117] border border-slate-200 dark:border-white/10 rounded-xl shadow-[0_8px_30px_rgb(0,0,0,0.8)] overflow-hidden max-h-60 overflow-y-auto custom-scrollbar p-1.5 space-y-0.5"
                          >
                            {availableProjects.map((p: any) => (
                              <div
                                key={p.id}
                                onClick={() => {
                                  setSelectedProjectId(p.id);
                                  setMaxMembers(p.maxMembers || 3);
                                  setIsDropdownOpen(false);
                                }}
                                className={`px-4 py-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer text-slate-700 dark:text-white flex justify-between items-center transition-all ${selectedProjectId === p.id
                                  ? "bg-red-500/10 text-red-400 font-semibold border border-red-500/20 rounded-lg"
                                  : "rounded-lg"
                                  }`}
                              >
                                <span>{p.name}</span>
                                <span className="text-[10px] uppercase font-bold text-slate-500 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/5 px-2.5 py-0.5 rounded-md">
                                  Default: {p.maxMembers}
                                </span>
                              </div>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </>
                  ) : (
                    <div className="flex items-center gap-2 p-3 bg-white/5 border border-rose-500/20 text-rose-400 rounded-xl text-xs">
                      <ShieldAlert className="w-4 h-4" />
                      No active projects found.
                    </div>
                  )}

                  {!editingPostId && (
                    <div className="flex justify-end mt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setIsManualProject(!isManualProject);
                          setIsDropdownOpen(false);
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all duration-300 border bg-emerald-500/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20 hover:border-emerald-500/40 hover:-translate-y-0.5 shadow-[0_0_10px_-3px_rgba(16,185,129,0.2)]"
                      >
                        {isManualProject ? (
                          <>
                            <span className="opacity-80">↩</span> Select from list
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5 opacity-80" /> Add project manually
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* Team Size Limit (Custom Switcher Buttons) */}
                <div>
                  <label className="text-xs font-bold tracking-widest text-gray-400 uppercase mb-2 block">
                    Max Team Size
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setMaxMembers(Math.max(minAllowedMembers, maxMembers - 1))}
                      className="w-12 h-12 flex items-center justify-center bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl hover:border-red-500 hover:bg-red-500/10 text-slate-800 dark:text-white font-bold text-lg transition-all select-none active:scale-95 cursor-pointer"
                    >
                      -
                    </button>
                    <div className="flex-1 h-12 flex items-center justify-center bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl font-bold text-sm text-slate-800 dark:text-white select-none">
                      {maxMembers} {maxMembers === 1 ? "Member" : "Members"}
                    </div>
                    <button
                      type="button"
                      onClick={() => setMaxMembers(Math.min(10, maxMembers + 1))}
                      className="w-12 h-12 flex items-center justify-center bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl hover:border-red-500 hover:bg-red-500/10 text-slate-800 dark:text-white font-bold text-lg transition-all select-none active:scale-95 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Description */}
                <div>
                  <label className="text-xs font-bold tracking-widest text-gray-400 uppercase mb-2 block">
                    Squad Description (Optional)
                  </label>
                  <textarea
                    rows={4}
                    placeholder="Tell other talents about your goals, working hours, and what skills you are looking for..."
                    value={squadDescription}
                    onChange={(e) => setSquadDescription(e.target.value)}
                    className="w-full bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-4 py-3 text-slate-800 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 transition-all duration-200 resize-y"
                  />
                </div>

                {/* Submit */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={
                      editingPostId
                        ? updatePostMutation.isPending
                        : (createPostMutation.isPending || !selectedProjectId)
                    }
                    className="w-full bg-gradient-to-r from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 text-white font-semibold py-3.5 rounded-xl shadow-[0_0_20px_rgba(220,38,38,0.3)] hover:shadow-[0_0_30px_rgba(239,68,68,0.5)] transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
                  >
                    {editingPostId
                      ? (updatePostMutation.isPending ? "Saving..." : "Save Changes")
                      : (createPostMutation.isPending ? "Assembling..." : "Publish Squad Post")}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MANAGE REQUESTS MODAL */}
      <AnimatePresence>
        {managePostId !== null && (
          <ManageRequestsModal
            postId={managePostId}
            onClose={() => {
              setManagePostId(null);
              utils.squads.getBoard.invalidate();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

/* SUBCOMPONENT: MANAGE REQUESTS MODAL */
function ManageRequestsModal({ postId, onClose }: { postId: number; onClose: () => void }) {
  const utils = trpc.useUtils();

  // Queries
  const { data: requests, isLoading } = trpc.squads.getRequests.useQuery({ postId });

  // Mutations
  const manageMutation = trpc.squads.manageRequest.useMutation({
    onSuccess: (data) => {
      if (data.action === "accepted") {
        toast.success("Applicant accepted into squad!");
      } else {
        toast.success("Application declined.");
      }
      utils.squads.getRequests.invalidate({ postId });
    },
    onError: (err) => {
      toast.error(err.message || "Failed to process request.");
    }
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      {/* Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm"
      />

      {/* Modal Body */}
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-xl bg-white/90 dark:bg-slate-900/60 backdrop-blur-2xl border border-slate-200 dark:border-white/10 rounded-2xl overflow-hidden shadow-2xl p-6 text-slate-800 dark:text-white"
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-6 border-b border-slate-200 dark:border-white/5 pb-4">
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Manage Applications</h2>
            <p className="text-xs text-slate-400">Accept or decline applicants looking to join your squad.</p>
          </div>
        </div>

        {/* Request List */}
        <div className="max-h-[350px] overflow-y-auto pr-1 space-y-3 custom-scrollbar">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2">
              <Loader2 className="w-8 h-8 animate-spin text-red-500" />
              <p className="text-xs text-slate-400">Fetching applicants...</p>
            </div>
          ) : !requests || requests.length === 0 ? (
            <div className="text-center py-12">
              <Users className="w-10 h-10 mx-auto text-slate-600 mb-2 opacity-30" />
              <p className="text-sm text-slate-400">No applicants yet.</p>
            </div>
          ) : (
            requests.map((req) => {
              const initials = req.applicantLogin.toUpperCase().slice(0, 2);
              const avatarSrc = req.applicantAvatarUrl
                ? (req.applicantAvatarUrl.startsWith("http") ? req.applicantAvatarUrl : `https://learn.zone01oujda.ma/git/avatars/${req.applicantAvatarUrl}`)
                : undefined;
              const dateStr = new Date(req.createdAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit"
              });

              return (
                <div
                  key={req.id}
                  className="flex items-center justify-between p-4 rounded-xl bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-white/5 hover:border-slate-300 dark:hover:border-white/10 transition-all"
                >
                  {/* Left info */}
                  <div className="flex items-center gap-3">
                    <Avatar className="w-9 h-9 border border-slate-200 dark:border-white/10">
                      <AvatarImage src={avatarSrc} alt={req.applicantLogin} className="object-cover" />
                      <AvatarFallback className="bg-red-600 text-xs text-white font-bold">{initials}</AvatarFallback>
                    </Avatar>
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-slate-800 dark:text-white">{req.applicantLogin}</span>
                      <span className="text-[10px] text-slate-500">Applied {dateStr}</span>
                    </div>
                  </div>

                  {/* Actions / Status */}
                  <div className="flex items-center gap-2">
                    {req.status === "pending" ? (
                      <>
                        <button
                          onClick={() => manageMutation.mutate({ requestId: req.id, action: "reject" })}
                          disabled={manageMutation.isPending}
                          className="p-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors active:scale-95"
                          title="Decline"
                        >
                          <X className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => manageMutation.mutate({ requestId: req.id, action: "accept" })}
                          disabled={manageMutation.isPending}
                          className="p-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 transition-colors active:scale-95"
                          title="Accept"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </>
                    ) : req.status === "accepted" ? (
                      <span className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Accepted
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Declined
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer info */}
        <div className="mt-6 border-t border-slate-200 dark:border-white/5 pt-4 flex items-center justify-between text-xs text-slate-400">
          <span>Close this panel to sync modifications with the board.</span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/15 text-slate-700 dark:text-white font-bold rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
}
