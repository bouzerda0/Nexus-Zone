import { useState, useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import {
  UserPlus, Users, Check, X, Search,
  CheckCircle2, ShieldAlert, Loader2, ChevronDown, Code2
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import SquadCard, { type SquadPost } from "@/components/SquadCard";
import {
  buildProfileLookup,
  collectGroupLogins,
  expandLoginCaseVariants,
  findMissingProfileLogins,
  normalizeLogin,
  resolveSquadLeaderAndMembers,
} from "@/lib/squads";

const SQUADS_CACHE_TTL_MS = 30_000;
const squadsCache = new Map<string, { data: SquadPost[]; expiresAt: number }>();

export default function Squads() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [searchParams, setSearchParams] = useSearchParams();
  // State
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");

  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setSearchQuery(qParam);
    }
  }, [searchParams]);
  const [statusFilter, setStatusFilter] = useState("All Squads");
  const [languageFilter, setLanguageFilter] = useState("All");
  const [isLangOpen, setIsLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const [managePostId, setManagePostId] = useState<number | null>(null);

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(event.target as Node)) {
        setIsLangOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Queries
  const [squads, setSquads] = useState<SquadPost[]>([]);
  const [boardLoading, setBoardLoading] = useState(true);
  const [boardError, setBoardError] = useState(false);
  const [boardErrorDetail, setBoardErrorDetail] = useState<any>(null);


  const currentUser = user?.login || user?.username || "";

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("jwt");
    const cacheKey = `${token || ""}:${currentUser}`;
    const cached = squadsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      setSquads(cached.data);
      setBoardLoading(false);
      setBoardError(false);
      return () => {
        cancelled = true;
      };
    }

    const fetchProjects = async () => {
      setBoardLoading(true);
      setBoardError(false);
      try {
        if (!token) throw new Error("Authentication required");

        const fetchGQL = (query: string, variables?: Record<string, unknown>) =>
          fetch("https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(variables ? { query, variables } : { query }),
          }).then(res => {
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            return res.json();
          });

        const normalizedCurrentUser = normalizeLogin(currentUser);

        const fetchMine = currentUser ? fetchGQL(
          `
          query GetMine($login: String!) {
            group(where: { object: { type: { _eq: "project" } }, members: { userLogin: { _eq: $login } } }) {
              id createdAt status captainLogin object { id name attrs } members { userLogin }
            }
          }
          `,
          { login: currentUser }
        ) : Promise.resolve({ data: { group: [] } });

        const fetchProgress = currentUser ? fetchGQL(
          `
          query GetMyProgress($login: String!) {
            progress(where: { object: { type: { _eq: "project" } }, userLogin: { _eq: $login } }) {
              isDone
              grade
              object { name }
            }
          }
          `,
          { login: currentUser }
        ) : Promise.resolve({ data: { progress: [] } });

        const [recentRes, myRes, progressRes] = await Promise.all([
          fetchGQL(`
            query GetRecent {
              group(where: { object: { type: { _eq: "project" } } }, limit: 100, order_by: { createdAt: desc }) {
                id createdAt status captainLogin object { id name attrs } members { userLogin }
              }
            }
          `),
          fetchMine,
          fetchProgress,
        ]);

        if (recentRes.errors) throw new Error(recentRes.errors[0]?.message || "GraphQL Error in Recent Projects");
        if (myRes.errors) throw new Error(myRes.errors[0]?.message || "GraphQL Error in My Projects");

        const userProgressMap: Record<string, number> = {};
        progressRes?.data?.progress?.forEach((p: any) => {
          const projName = p.object?.name;
          if (projName && p.isDone) {
            if (userProgressMap[projName] === undefined || p.grade > userProgressMap[projName]) {
              userProgressMap[projName] = p.grade;
            }
          }
        });

        const combinedGroups = [...(recentRes.data?.group || []), ...(myRes.data?.group || [])];
        let uniqueGroups = Array.from(
          new Map(combinedGroups.map((item: any) => [item.id, item])).values()
        ) as any[];

        // 1. Filter out "piscine" and "quest-08-project" projects
        uniqueGroups = uniqueGroups.filter((item: any) => {
          const name = item.object?.name?.toLowerCase() || "";
          return !name.includes("piscine") && !name.includes("quest-08-project");
        });

        // 2. Sort from newest to oldest (descending)
        uniqueGroups.sort((a: any, b: any) => {
          const dateA = new Date(a.createdAt || 0).getTime();
          const dateB = new Date(b.createdAt || 0).getTime();
          return dateB - dateA; // Highest timestamp (newest) comes first
        });

        // Deduplicate user's projects so only the latest attempt is shown
        const seenMyProjects = new Set<string>();
        uniqueGroups = uniqueGroups.filter((groupObj: any) => {
          const isMyGroup =
            Boolean(normalizedCurrentUser) &&
            (groupObj.members?.some((m: any) => normalizeLogin(m.userLogin) === normalizedCurrentUser) ||
              normalizeLogin(groupObj.captainLogin) === normalizedCurrentUser);

          if (isMyGroup) {
            const projName = groupObj.object?.name;
            if (projName) {
              if (seenMyProjects.has(projName)) {
                return false; // Hide older duplicate/failed attempts
              }
              seenMyProjects.add(projName);
            }
          }

          return true; // Keep all non-user groups for the "All Squads" feed normally
        });

        // Collect all leader/member logins and batch-fetch profiles with case variants
        const profileEntries: Array<{
          login?: string | null;
          avatarUrl?: string | null;
          firstName?: string | null;
          lastName?: string | null;
        }> = [];

        const allGroupLogins = expandLoginCaseVariants(collectGroupLogins(uniqueGroups));
        const BATCH_SIZE = 200;

        for (let i = 0; i < allGroupLogins.length; i += BATCH_SIZE) {
          const batch = allGroupLogins.slice(i, i + BATCH_SIZE);
          try {
            const pvRes = await fetchGQL(
              `
              query GetLeaderProfiles($logins: [String!]!) {
                user_public_view(where: { login: { _in: $logins } }) {
                  login
                  firstName
                  lastName
                  avatarUrl
                }
              }
              `,
              { logins: batch }
            );
            if (!pvRes.errors && Array.isArray(pvRes.data?.user_public_view)) {
              profileEntries.push(...pvRes.data.user_public_view);
            }
          } catch {
            // Non-blocking: fall back to scoped event_user query below
          }
        }

        const profileMap = buildProfileLookup(profileEntries);

        // Fallback scoped event_user query for any leaders/members still missing profiles or avatars
        const missingLogins = expandLoginCaseVariants(
          findMissingProfileLogins(uniqueGroups, profileMap)
        );
        if (missingLogins.length > 0) {
          for (let i = 0; i < missingLogins.length; i += BATCH_SIZE) {
            const batch = missingLogins.slice(i, i + BATCH_SIZE);
            try {
              const euRes = await fetchGQL(
                `
                query GetMissingEventUserProfiles($logins: [String!]!) {
                  event_user(where: { userLogin: { _in: $logins } }, limit: 1000) {
                    userLogin
                    publicUser { avatarUrl firstName lastName }
                  }
                }
                `,
                { logins: batch }
              );
              if (!euRes.errors && Array.isArray(euRes.data?.event_user)) {
                const fallbackRows = euRes.data.event_user.map((eu: any) => ({
                  login: eu.userLogin,
                  avatarUrl: eu.publicUser?.avatarUrl,
                  firstName: eu.publicUser?.firstName,
                  lastName: eu.publicUser?.lastName,
                }));
                const merged = buildProfileLookup([...profileEntries, ...fallbackRows]);
                for (const [k, v] of merged.entries()) {
                  profileMap.set(k, v);
                }
              }
            } catch {
              // Non-blocking: SquadCard gracefully falls back to initials
            }
          }
        }

        const mappedProjects: SquadPost[] = uniqueGroups.map((groupObj: any) => {
          const { captainLogin, captainAvatarUrl, members } = resolveSquadLeaderAndMembers(
            groupObj,
            profileMap
          );

          const isMyGroup =
            Boolean(normalizedCurrentUser) &&
            members.some((m) => normalizeLogin(m.login) === normalizedCurrentUser);
          let finalStatus: SquadPost["status"] = "In Progress";
          
          if (isMyGroup) {
            const projName = groupObj.object?.name;
            const myGrade = userProgressMap[projName];
          
            if (myGrade !== undefined) {
              if (myGrade >= 0.99) {
                finalStatus = "Succeeded";
              } else {
                finalStatus = "Failed";
              }
            }
          }

          return {
            id: groupObj.id,
            authorId: 0,
            authorLogin: captainLogin || "",
            authorAvatarUrl: captainAvatarUrl,
            captainLogin,
            projectId: String(groupObj.object?.id || groupObj.id),
            projectName: groupObj.object?.name || "Unknown Project",
            description: "Official Zone 01 Curriculum Project. Form a squad and complete this project together!",
            currentMembers: Math.max(1, members.length || 1),
            maxMembers: groupObj.object?.attrs?.groupMax || 1,
            status: finalStatus,
            language: groupObj.object?.attrs?.language || "General",
            createdAt: groupObj.createdAt || new Date().toISOString(),
            currentUserRequestStatus: null,
            members,
          };
        });

        squadsCache.set(cacheKey, { data: mappedProjects, expiresAt: Date.now() + SQUADS_CACHE_TTL_MS });
        if (!cancelled) {
          setSquads(mappedProjects);
        }
      } catch (err: any) {
        if (cancelled) return;
        console.error("Fetch error:", err);
        setBoardError(true);
        setBoardErrorDetail(err);
      } finally {
        if (!cancelled) {
          setBoardLoading(false);
        }
      }
    };

    void fetchProjects();
    return () => {
      cancelled = true;
    };
  }, [currentUser]);



  // Handle URL Parameters
  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setSearchQuery(qParam);
    }

    const manageId = searchParams.get("manage");

    if (manageId && squads.length > 0) {
      const post = squads.find(p => p.id === parseInt(manageId));
      if (post && post.authorId === user?.id) {
        setManagePostId(post.id);
      }
      // Clean up param
      searchParams.delete("manage");
    }
  }, [searchParams, squads, user?.id, setSearchParams]);

  // Extract Unique Languages
  const uniqueLanguages = ["All", ...Array.from(
    new Set(squads.map(post => post.language || "General"))
  )].filter(Boolean) as string[];

  // Filter posts
  const filteredPosts = squads.filter((post) => {
    // 1. Search Logic
    const matchesSearch = post.projectName.toLowerCase().includes(searchQuery.toLowerCase());

    // 2. Status Logic
    let matchesStatus = true;
    if (statusFilter === "My Squads") {
      const currentUserStr = (user?.login || user?.username || "").toLowerCase();
      matchesStatus = post.members?.some(m => m.login?.toLowerCase() === currentUserStr) || false;
    }

    // 3. Language Logic
    const matchesLanguage = languageFilter === "All" || (post.language || "General") === languageFilter;

    return matchesSearch && matchesStatus && matchesLanguage;
  }) || [];


  return (
    <div className="min-h-screen py-10 px-4 md:px-8 text-foreground bg-transparent">
      {/* HEADER SECTION */}
      <div className="max-w-7xl mx-auto mb-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="flex items-center px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold tracking-wider bg-purple-500/10 border border-purple-500/20 text-purple-400 shadow-[0_0_10px_-3px_rgba(168,85,247,0.3)]">
              TEAM MATCHMAKING
            </span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <UserPlus className="w-8 h-8 text-purple-500" />
            Nexus Squads
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Form groups, find matching team members, and complete curriculum projects together.
          </p>
        </div>

        <Link
          to="/squad-audit-hub"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          Open Audit &amp; Squad Hub
        </Link>
      </div>

      {/* FILTER & SEARCH CONTROLS */}
      <div className="w-full flex flex-col md:flex-row justify-between items-center gap-4 mb-8 max-w-7xl mx-auto">
        {/* Search Bar */}
        <div className="relative w-full md:w-1/3">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          </div>
          <input
            type="text"
            placeholder="Search projects (e.g., forum, math-skills)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 rounded-xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-purple-500/50 focus:ring-1 focus:ring-purple-500/50 transition-all shadow-inner"
          />
        </div>

        {/* Right Controls: Tabs + Dropdown */}
        <div className="flex flex-col sm:flex-row items-center gap-4 w-full md:w-auto justify-end">
          {/* Status Pills */}
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide">
            {["All Squads", "My Squads"].map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`whitespace-nowrap px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300 border ${
                  statusFilter === status
                    ? "bg-purple-500/10 text-purple-500 dark:text-purple-400 border-purple-500/30 shadow-[0_0_15px_rgba(168,85,247,0.1)]"
                    : "bg-transparent text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/5 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          {/* Language Dropdown (Custom UI) */}
          <div className="relative flex-shrink-0 w-full sm:w-48" ref={langRef}>
            <button
              onClick={() => setIsLangOpen(!isLangOpen)}
              className="w-full flex items-center justify-between px-4 py-2.5 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all duration-300 shadow-sm focus:outline-none focus:border-purple-500/50 focus:ring-1 focus:ring-purple-500/50"
            >
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-purple-500" />
                <span className="truncate">{languageFilter === "All" ? "All Languages" : languageFilter}</span>
              </div>
              <ChevronDown className={`w-4 h-4 transition-transform duration-300 flex-shrink-0 ${isLangOpen ? "rotate-180 text-purple-500" : "text-slate-400"}`} />
            </button>
            
            <AnimatePresence>
              {isLangOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  transition={{ duration: 0.2 }}
                  className="absolute right-0 top-full mt-2 w-full sm:w-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl shadow-xl overflow-hidden z-50 p-1.5"
                >
                  <div className="max-h-60 overflow-y-auto custom-scrollbar pr-1">
                    {uniqueLanguages.map(lang => (
                      <button
                        key={lang}
                        onClick={() => {
                          setLanguageFilter(lang);
                          setIsLangOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 mb-0.5 last:mb-0 ${
                          languageFilter === lang 
                            ? "bg-purple-50 dark:bg-purple-500/10 text-purple-600 dark:text-purple-400" 
                            : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        <span className="truncate">{lang === "All" ? "All Languages" : lang}</span>
                        {languageFilter === lang && <Check className="w-4 h-4 flex-shrink-0" />}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* SQUAD BOARD GRID */}
      <div className="max-w-7xl mx-auto">
        {boardError ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <ShieldAlert className="w-10 h-10 text-rose-500" />
            <div className="text-red-500 dark:text-red-400 text-center py-2">Error loading squads.</div>
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">{boardErrorDetail?.message || "An unexpected error occurred."}</p>
          </div>
        ) : boardLoading && (squads.length === 0) ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <Loader2 className="w-10 h-10 animate-spin text-purple-500" />
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">Scanning Nexus boards...</p>
          </div>
        ) : squads.length === 0 || filteredPosts.length === 0 ? (
          <div className="text-center py-20 bg-slate-100/50 dark:bg-slate-900/25 backdrop-blur-md rounded-3xl border border-slate-200 dark:border-white/5 p-8">
            <Users className="w-12 h-12 mx-auto text-slate-400 dark:text-slate-600 mb-4 opacity-40" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">No Squads Found</h3>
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
                    onManageRequests={setManagePostId}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </div>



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
    onError: (err: any) => {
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
        className="absolute inset-0 bg-slate-900/40 dark:bg-slate-950/80 backdrop-blur-sm"
      />

      {/* Modal Body */}
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-xl bg-white/95 dark:bg-slate-900/60 backdrop-blur-2xl border border-slate-200 dark:border-white/10 rounded-2xl overflow-hidden shadow-2xl p-6 text-slate-900 dark:text-white"
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-6 border-b border-slate-200 dark:border-white/5 pb-4">
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Manage Applications</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Accept or decline applicants looking to join your squad.</p>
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
                  className="flex items-center justify-between p-4 rounded-xl bg-slate-950/40 border border-white/5 hover:border-white/10 transition-all"
                >
                  {/* Left info */}
                  <div className="flex items-center gap-3">
                    <Avatar className="w-9 h-9 border border-white/10">
                      <AvatarImage src={avatarSrc} alt={req.applicantLogin} className="object-cover" />
                      <AvatarFallback className="bg-red-600 text-xs text-white font-bold">{initials}</AvatarFallback>
                    </Avatar>
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-white">{req.applicantLogin}</span>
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
        <div className="mt-6 border-t border-white/5 pt-4 flex items-center justify-between text-xs text-slate-400">
          <span>Close this panel to sync modifications with the board.</span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white font-bold rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
}
