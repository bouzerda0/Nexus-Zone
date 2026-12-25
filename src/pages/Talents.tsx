import { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { motion } from "framer-motion";
import { Users, Code2, Github, Linkedin, Search } from "lucide-react";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import {
  GO_SELECTION_PATHS,
  buildTalentsByCohortMap,
  computeCohortSummaries,
  createTalentsLoader,
  extractBannedTalentLogins,
  extractGraphqlCohortLabel,
  getSortedCohortNames,
  normalizeAndClassifyTalents,
  normalizeCohortFilter,
  normalizeTalentLogin,
  resolveGoCohortByLogin,
  type GoSelectionEvent,
  type GoSelectionParticipant,
  type NormalizedTalent,
} from "@/lib/cohorts";
import { normalizeZone01Avatar } from "@/lib/squads";

const ACCENT = "#3b82f6";
const GRAPHQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";

const TALENTS_QUERY = `
query GetTalentsData {
  event_user(
    where: { 
      event: { path: { _eq: "/oujda/module" } }
      level: { _gt: 0 }
    }
    order_by: { level: desc }
    limit: 2000
  ) {
    userLogin
    userName
    level
    userAuditRatio
    createdAt
    publicUser {
      avatarUrl
      firstName
      lastName
    }
  }
}
`;

const TALENT_COHORT_LABELS_QUERY = `
query GetTalentCohortLabels {
  event_user(
    where: {
      event: { cohorts: { labelName: { _is_null: false } } }
    }
    limit: 2000
  ) {
    userLogin
    event {
      path
      createdAt
      cohorts {
        labelName
      }
    }
  }
}
`;

const GO_SELECTION_EVENTS_QUERY = `
query GetGoSelectionEvents($paths: [String!]!) {
  event(
    where: {
      path: { _in: $paths }
      object: { type: { _eq: "piscine" } }
    }
    order_by: { startAt: asc }
  ) {
    id
    path
    startAt
    endAt
  }
}
`;

const GO_SELECTION_PARTICIPANTS_QUERY = `
query GetGoSelectionParticipants($eventIds: [Int!]!) {
  event_user(
    where: { eventId: { _in: $eventIds } }
    limit: 5000
  ) {
    eventId
    userLogin
  }
}
`;

const BANNED_TALENTS_QUERY = `
query GetBannedTalents {
  user_public_view(where: { canAccessPlatform: { _eq: false } }) {
    login
    canAccessPlatform
  }
}
`;

export default function Talents() {
  return <ErrorBoundary><TalentsPage /></ErrorBoundary>;
}

const TALENTS_CACHE_TTL_MS = 60_000;
const GQL_REQUEST_TIMEOUT_MS = 12_000;
const talentsLoader = createTalentsLoader(TALENTS_CACHE_TTL_MS);

function TalentsPage() {
  const [talents, setTalents] = useState<NormalizedTalent[]>(() => {
    const token = localStorage.getItem("jwt");
    if (!token) return [];
    return talentsLoader.getCached(token) ?? [];
  });
  const [loading, setLoading] = useState(() => {
    const token = localStorage.getItem("jwt");
    if (!token) return true;
    return talentsLoader.getCached(token) === null;
  });
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");
  const [selectedCohort, setSelectedCohort] = useState(() =>
    normalizeCohortFilter(searchParams.get("cohort"))
  );

  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setSearchQuery(qParam);
    }
    const cohortParam = searchParams.get("cohort");
    if (cohortParam !== null && cohortParam.trim()) {
      setSelectedCohort(normalizeCohortFilter(cohortParam));
    }
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("jwt");
    const forceRefresh = reloadNonce > 0;

    if (!forceRefresh && token) {
      const cached = talentsLoader.getCached(token);
      if (cached) {
        setTalents(cached);
        setError(null);
        setLoading(false);
        return () => {
          cancelled = true;
        };
      }
    }

    const fetchGql = async (query: string, variables?: Record<string, unknown>) => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort("timeout"),
        GQL_REQUEST_TIMEOUT_MS
      );
      try {
        const res = await fetch(GRAPHQL_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(variables ? { query, variables } : { query }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        return res.json();
      } catch (err) {
        if (controller.signal.aborted) {
          throw new Error("Request timed out while loading talents");
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    const fetchTalents = async () => {
      setLoading(true);
      setError(null);
      try {
        if (!token) throw new Error("Authentication required");

        const result = await talentsLoader.load(
          token,
          async () => {
            let degraded = false;

            const talentsPromise = fetchGql(TALENTS_QUERY);
            const cohortLabelsPromise = fetchGql(TALENT_COHORT_LABELS_QUERY).catch(() => {
              degraded = true;
              return null;
            });
            const bannedTalentsPromise = fetchGql(BANNED_TALENTS_QUERY).catch(() => {
              degraded = true;
              return null;
            });

            // Chain Go participants directly onto Go events so it overlaps with
            // TALENTS_QUERY / labels / banned instead of waiting for Promise.all.
            const goCohortPromise = (async () => {
              const goEventsJson = await fetchGql(GO_SELECTION_EVENTS_QUERY, {
                paths: [...GO_SELECTION_PATHS],
              }).catch(() => {
                degraded = true;
                return null;
              });

              if (!goEventsJson || goEventsJson.errors || !Array.isArray(goEventsJson.data?.event)) {
                degraded = true;
                return new Map<string, string>();
              }

              const goEvents: GoSelectionEvent[] = goEventsJson.data.event;
              const goEventIds = goEvents
                .map((ev) => ev?.id)
                .filter((id): id is number => typeof id === "number" && Number.isFinite(id));

              if (goEventIds.length === 0) {
                return new Map<string, string>();
              }

              const goParticipantsJson = await fetchGql(GO_SELECTION_PARTICIPANTS_QUERY, {
                eventIds: goEventIds,
              }).catch(() => {
                degraded = true;
                return null;
              });

              if (
                !goParticipantsJson ||
                goParticipantsJson.errors ||
                !Array.isArray(goParticipantsJson.data?.event_user)
              ) {
                degraded = true;
                return new Map<string, string>();
              }

              const goParticipants: GoSelectionParticipant[] = goParticipantsJson.data.event_user;
              return goParticipants.length > 0
                ? resolveGoCohortByLogin(goEvents, goParticipants)
                : new Map<string, string>();
            })();

            const [talentsJson, cohortLabelsJson, goCohortLabels, bannedTalentsJson] =
              await Promise.all([
                talentsPromise,
                cohortLabelsPromise,
                goCohortPromise,
                bannedTalentsPromise,
              ]);

            if (talentsJson.errors) {
              throw new Error(talentsJson.errors[0]?.message || "GraphQL Error");
            }

            const externalCohortLabels = new Map<string, string>();
            if (cohortLabelsJson && !cohortLabelsJson.errors && Array.isArray(cohortLabelsJson.data?.event_user)) {
              for (const row of cohortLabelsJson.data.event_user) {
                const key = normalizeTalentLogin(row?.userLogin);
                if (!key || externalCohortLabels.has(key)) continue;
                const label = extractGraphqlCohortLabel(row);
                if (label) {
                  externalCohortLabels.set(key, label);
                }
              }
            } else if (cohortLabelsJson?.errors) {
              degraded = true;
            }

            if (bannedTalentsJson?.errors) {
              degraded = true;
            }

            const rawUsers = Array.isArray(talentsJson.data?.event_user)
              ? talentsJson.data.event_user
              : [];

            const bannedLogins =
              bannedTalentsJson &&
              !bannedTalentsJson.errors &&
              Array.isArray(bannedTalentsJson.data?.user_public_view)
                ? extractBannedTalentLogins(bannedTalentsJson.data.user_public_view)
                : undefined;

            const parsedTalents = normalizeAndClassifyTalents(
              rawUsers,
              externalCohortLabels,
              goCohortLabels,
              bannedLogins
            );

            return { data: parsedTalents, degraded };
          },
          { forceRefresh }
        );

        if (!cancelled) {
          setTalents(result.data);
        }
      } catch (err: any) {
        if (cancelled) return;
        console.error("Fetch Talents Error:", err);
        setError(err?.message || "An unexpected error occurred while fetching talents");
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void fetchTalents();
    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  const cohortNames = useMemo(() => getSortedCohortNames(talents), [talents]);

  const cohortSummaries = useMemo(() => computeCohortSummaries(talents), [talents]);

  const cohortSummaryMap = useMemo(() => {
    const map = new Map<string, (typeof cohortSummaries)[number]>();
    for (const summary of cohortSummaries) {
      map.set(summary.name, summary);
    }
    return map;
  }, [cohortSummaries]);

  const talentsByCohort = useMemo(() => buildTalentsByCohortMap(talents), [talents]);

  const filteredTalents = useMemo(() => {
    const bucket = talentsByCohort.get(selectedCohort) ?? [];
    const trimmed = searchQuery.trim();
    if (!trimmed) return bucket;

    const searchLower = trimmed.toLowerCase();
    return bucket.filter(
      (t) =>
        t.login.toLowerCase().includes(searchLower) ||
        t.userName.toLowerCase().includes(searchLower) ||
        t.firstName.toLowerCase().includes(searchLower) ||
        t.lastName.toLowerCase().includes(searchLower)
    );
  }, [talentsByCohort, searchQuery, selectedCohort]);

  const activeStats = useMemo(() => {
    if (selectedCohort !== "All") {
      return cohortSummaryMap.get(selectedCohort) ?? {
        name: selectedCohort,
        memberCount: 0,
        avgLevel: 0,
        avgAuditRatio: 0,
      };
    }
    const count = talents.length;
    const avgLevel = count > 0
      ? Math.round((talents.reduce((sum, t) => sum + t.level, 0) / count) * 10) / 10
      : 0;
    const avgAuditRatio = count > 0
      ? Math.round((talents.reduce((sum, t) => sum + t.auditRatio, 0) / count) * 100) / 100
      : 0;
    return {
      name: "All Cohorts",
      memberCount: count,
      avgLevel,
      avgAuditRatio,
    };
  }, [selectedCohort, cohortSummaryMap, talents]);

  const cohortTabs = useMemo(() => ["All", ...cohortNames], [cohortNames]);

  return (
    <div className="min-h-screen px-4 md:px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
        <Link to="/hub" className="transition-colors hover:text-foreground" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
        <span className="mx-2">/</span><span>Talent</span>
      </div>

      <div className="mb-8 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold pl-4 !text-[#3b82f6]" style={{ borderLeft: `4px solid ${ACCENT}` }}>
            Talent Directory
          </h1>
          <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
            Discover and connect with {filteredTalents.length} Zone 01 Oujda talent{filteredTalents.length === 1 ? "" : "s"}
          </p>
        </div>

        {!loading && talents.length > 0 && (
          <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 tabular-nums">
            <span>
              <strong className="text-slate-900 dark:text-white">{activeStats.memberCount}</strong> in {activeStats.name}
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
            <span>
              Avg Level <strong className="text-slate-900 dark:text-white">{activeStats.avgLevel}</strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
            <span>
              Avg Ratio <strong className="text-slate-900 dark:text-white">{activeStats.avgAuditRatio.toFixed(2)}</strong>
            </span>
          </div>
        )}
      </div>

      <div className="sticky top-[68px] z-30 mb-8 flex flex-col gap-4">
        <div className="w-full overflow-x-auto pb-2 custom-scrollbar hide-scrollbar" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          <div className="flex items-center gap-2 w-max">
            {cohortTabs.map(cohort => {
              const count = cohort === "All"
                ? talents.length
                : (cohortSummaryMap.get(cohort)?.memberCount ?? 0);
              return (
                <button
                  key={cohort}
                  onClick={() => setSelectedCohort(cohort)}
                  className={`px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 whitespace-nowrap ${
                    selectedCohort === cohort
                      ? "bg-[#3b82f6] text-white shadow-[0_0_15px_rgba(59,130,246,0.4)] border border-[#3b82f6]"
                      : "bg-white/75 dark:bg-slate-800/75 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 hover:border-[#3b82f6]/50"
                  }`}
                >
                  {cohort === "All" ? `All Cohorts (${count})` : `${cohort} (${count})`}
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative w-full">
          <Search
            size={18}
            className="absolute left-5 top-1/2 -translate-y-1/2"
            style={{ color: "hsl(var(--foreground) / 0.3)" }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by username, first name or last name..."
            className="w-full bg-white/70 dark:bg-slate-900/70 border border-slate-300 dark:border-slate-700 rounded-full py-3.5 pl-12 pr-6 text-sm text-foreground outline-none transition-all duration-300 focus:border-purple-500/60 dark:focus:border-purple-500/60 focus:shadow-[0_0_20px_rgba(162,155,254,0.15)] placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
          {searchQuery && (
            <span className="absolute right-5 top-1/2 -translate-y-1/2 text-xs px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-500 font-medium">
              {filteredTalents.length} result{filteredTalents.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </div>

      {error ? (
        <EmptyState title="Error Loading Talents" description={error} icon={Users}>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="px-5 py-2 rounded-full text-sm font-semibold bg-[#3b82f6] text-white border border-[#3b82f6] hover:bg-[#2563eb] transition-colors"
          >
            Retry
          </button>
        </EmptyState>
      ) : loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => (
            <Skeleton key={i} className="h-[220px]" />
          ))}
        </div>
      ) : filteredTalents.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {filteredTalents.map((talent) => (
            <TalentCard key={`${selectedCohort}:${talent.login}`} talent={talent} />
          ))}
        </div>
      ) : (
        <EmptyState
          title="No talents found"
          description={searchQuery ? `No talents match "${searchQuery}". Try a different search term.` : "No talents registered yet."}
          icon={Users}
        />
      )}
    </div>
  );
}

function TalentCard({ talent }: { talent: NormalizedTalent }) {
  const joinedDate = talent.createdAt
    ? new Date(talent.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
    : 'Unknown Date';
  const avatarSrc =
    normalizeZone01Avatar(talent.avatarUrl) ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(talent.login)}&background=random`;

  let extraCardStyle = "";
  let badgeStyle = "text-gray-400";
  let badgeContent = `#${talent.displayRank}`;

  if (talent.displayRank === 1) {
    extraCardStyle = "ring-2 ring-yellow-400/80 shadow-lg shadow-yellow-100";
    badgeStyle = "bg-yellow-100 text-yellow-700 px-2 py-1";
    badgeContent = "🥇 #1";
  } else if (talent.displayRank === 2) {
    extraCardStyle = "ring-2 ring-gray-300 shadow-lg shadow-gray-100";
    badgeStyle = "bg-gray-100 text-gray-700 px-2 py-1";
    badgeContent = "🥈 #2";
  } else if (talent.displayRank === 3) {
    extraCardStyle = "ring-2 ring-amber-600/50 shadow-lg shadow-orange-100";
    badgeStyle = "bg-orange-100 text-amber-800 px-2 py-1";
    badgeContent = "🥉 #3";
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
    >
      <Link
        to={`/profile/${talent.login}`}
        className="block no-underline"
      >
        <div
          className={`group relative flex flex-col items-center text-center p-4 bg-white/55 dark:bg-slate-800/50 border border-white/60 dark:border-slate-700/60 rounded-3xl hover:-translate-y-2 hover:shadow-2xl hover:bg-white/70 dark:hover:bg-slate-800/65 transition-all duration-300 h-full max-w-[260px] mx-auto w-full ${extraCardStyle}`}
        >
          {/* Rank Badge */}
          {talent.displayRank && (
            <div className={`absolute top-3 right-3 flex items-center justify-center rounded-full text-xs font-bold ${badgeStyle}`}>
              {badgeContent}
            </div>
          )}

          <img
            src={avatarSrc}
            onError={(e: any) => {
              e.target.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(talent.login)}&background=random`;
            }}
            className="w-24 h-24 rounded-full object-cover mx-auto ring-2 ring-purple-500/30 group-hover:ring-purple-500 transition-all shadow-lg bg-white mt-4"
            alt={talent.login}
          />

          <h3 className="text-lg font-bold text-slate-800 dark:text-white mt-4 truncate w-full group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
            @{talent.login}
          </h3>
          
          <div className="flex flex-col items-center gap-1 mt-1 mb-3">
            <span className="text-xs font-semibold text-purple-600 dark:text-purple-400">
              {talent.cohort}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Joined: {joinedDate}
            </span>
          </div>
          
          <div className="flex flex-wrap justify-center items-center gap-2 mt-auto">
            <div className="text-[10px] font-semibold text-teal-700 bg-teal-100 dark:bg-teal-500/20 dark:text-teal-300 px-2.5 py-0.5 rounded-full shadow-sm border border-teal-200 dark:border-teal-500/30">
              Level: {talent.level}
            </div>
            <div className="text-[10px] font-semibold text-indigo-700 bg-indigo-100 dark:bg-indigo-500/20 dark:text-indigo-300 px-2.5 py-0.5 rounded-full shadow-sm border border-indigo-200 dark:border-indigo-500/30">
              Audit: {(Number(talent.auditRatio) || 0).toFixed(2)}
            </div>
          </div>

          <div className="flex items-center justify-center gap-4 border-t border-slate-200/50 dark:border-slate-700/50 w-full mt-4 pt-4">
            <Code2 size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            <Github size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            <Linkedin size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
