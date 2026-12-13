import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  Code2,
  CornerDownLeft,
  Loader2,
  MapPin,
  Search,
  Users,
  X,
} from "lucide-react";
import { discoverPiscines, fetchPiscineProgram } from "@/lib/piscine-graphql";
import { discoverGithubSubjectsIndex } from "@/lib/piscine-github";
import {
  OPEN_GLOBAL_SEARCH_EVENT,
  buildCampusMapSearchItems,
  buildPiscineSearchItems,
  buildSquadSearchItems,
  searchGlobalItems,
  type GlobalSearchCategory,
  type GlobalSearchItem,
  type SquadSearchInput,
} from "@/lib/global-search";
import type { PiscineDiscoveryResult, PiscineProgramData } from "@/types/piscine";
import type { GithubSubjectsIndex } from "@/types/piscine-github";
import type { CampusMapStateResponse, SeatPresence } from "@contracts/nexus-map";

const LIVE_CACHE_TTL_MS = 30_000;

const CATEGORY_TABS: Array<{
  id: GlobalSearchCategory;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "subject", label: "Subjects" },
  { id: "exercise", label: "Exercises" },
  { id: "squad", label: "Squads" },
  { id: "map", label: "Campus Map" },
];

const CATEGORY_LABEL: Record<Exclude<GlobalSearchCategory, "all">, string> = {
  subject: "Subject",
  exercise: "Exercise",
  squad: "Squad",
  map: "Campus Map",
};

const GRAPHQL_URL = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";

let squadsMemoryCache: { data: SquadSearchInput[]; expiresAt: number; tokenKey: string } | null = null;
let mapSeatsMemoryCache: { data: SeatPresence[]; expiresAt: number } | null = null;

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function renderCategoryIcon(category: GlobalSearchItem["category"]) {
  switch (category) {
    case "subject":
      return <BookOpen size={15} aria-hidden="true" className="text-cyan-600 dark:text-cyan-400" />;
    case "exercise":
      return <Code2 size={15} aria-hidden="true" className="text-violet-600 dark:text-violet-400" />;
    case "squad":
      return <Users size={15} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />;
    case "map":
      return <MapPin size={15} aria-hidden="true" className="text-amber-600 dark:text-amber-400" />;
  }
}

export default function GlobalSearchModal() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<GlobalSearchCategory>("all");
  const [activeIndex, setActiveIndex] = useState(0);

  const [discovery, setDiscovery] = useState<PiscineDiscoveryResult | null>(null);
  const [programsBySlug, setProgramsBySlug] = useState<Record<string, PiscineProgramData | undefined>>({});
  const [githubIndex, setGithubIndex] = useState<GithubSubjectsIndex | null>(null);
  const [squads, setSquads] = useState<SquadSearchInput[]>([]);
  const [mapSeats, setMapSeats] = useState<SeatPresence[]>([]);
  const [isHydrating, setIsHydrating] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Sync already-cached React Query data immediately when opened
  const syncFromQueryCache = useCallback(() => {
    const discoveryEntries = queryClient.getQueriesData<PiscineDiscoveryResult>({
      queryKey: ["piscine", "discovery"],
    });
    const cachedDiscovery = discoveryEntries.find(([, val]) => Boolean(val))?.[1] ?? null;
    if (cachedDiscovery) {
      setDiscovery(cachedDiscovery);
    }

    const programEntries = queryClient.getQueriesData<PiscineProgramData>({
      queryKey: ["piscine", "program"],
    });
    const nextPrograms: Record<string, PiscineProgramData> = {};
    for (const [, val] of programEntries) {
      if (val?.slug) {
        nextPrograms[val.slug] = val;
      }
    }
    if (Object.keys(nextPrograms).length > 0) {
      setProgramsBySlug((prev) => ({ ...prev, ...nextPrograms }));
    }

    return { cachedDiscovery, cachedPrograms: nextPrograms };
  }, [queryClient]);

  // Global Cmd+K / Ctrl+K shortcut & custom trigger listener
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        setIsOpen((prev) => {
          if (prev) {
            e.preventDefault();
            return false;
          }
          return prev;
        });
      }
    };

    const handleOpenEvent = () => {
      setIsOpen(true);
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    window.addEventListener(OPEN_GLOBAL_SEARCH_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
      window.removeEventListener(OPEN_GLOBAL_SEARCH_EVENT, handleOpenEvent);
    };
  }, []);

  // Focus input & hydrate indexes whenever modal opens
  useEffect(() => {
    if (!isOpen) return;

    setActiveIndex(0);
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);

    const controller = new AbortController();
    const token = (() => {
      try {
        return window.localStorage.getItem("jwt");
      } catch {
        return null;
      }
    })();

    const { cachedDiscovery, cachedPrograms } = syncFromQueryCache();
    const unsubscribeCache = queryClient.getQueryCache().subscribe(() => {
      if (active) {
        syncFromQueryCache();
      }
    });

    if (squadsMemoryCache && squadsMemoryCache.tokenKey === (token || "") && squadsMemoryCache.expiresAt > Date.now()) {
      setSquads(squadsMemoryCache.data);
    }
    if (mapSeatsMemoryCache && mapSeatsMemoryCache.expiresAt > Date.now()) {
      setMapSeats(mapSeatsMemoryCache.data);
    }

    let active = true;
    const hydrate = async () => {
      setIsHydrating(true);
      try {
        const tasks: Array<Promise<void>> = [];

        // 1. GitHub 01-Edu subjects directory index (cached 30m/6h)
        tasks.push(
          discoverGithubSubjectsIndex(controller.signal)
            .then((idx) => {
              if (active) setGithubIndex(idx);
            })
            .catch((err) => {
              if (!isAbortError(err)) {
                // Silent fallback: campus & GraphQL items remain searchable
              }
            })
        );

        // 2. Piscine catalog + top enrolled/recent programs
        if (token) {
          tasks.push(
            (async () => {
              const disc =
                cachedDiscovery ??
                (await queryClient.fetchQuery({
                  queryKey: ["piscine", "discovery", token.slice(-12)],
                  queryFn: ({ signal }) => discoverPiscines(signal),
                  staleTime: 2 * 60_000,
                }));

              if (!disc || !active || controller.signal.aborted) return;
              setDiscovery(disc);

              const prioritized = [...disc.catalog]
                .sort((a, b) => {
                  const aEnrolled = a.sessions.some((s) => s.currentUserEnrolled) ? 1 : 0;
                  const bEnrolled = b.sessions.some((s) => s.currentUserEnrolled) ? 1 : 0;
                  return bEnrolled - aEnrolled;
                })
                .slice(0, 4);

              await Promise.all(
                prioritized.map(async (track) => {
                  if (cachedPrograms[track.slug]) return;
                  const primaryObjectId =
                    track.latestSession.objectId ??
                    track.sessions.find((s) => s.objectId !== null)?.objectId ??
                    null;

                  try {
                    const prog = await queryClient.fetchQuery({
                      queryKey: [
                        "piscine",
                        "program",
                        track.slug,
                        primaryObjectId,
                        token.slice(-12),
                      ],
                      queryFn: ({ signal }) =>
                        fetchPiscineProgram(
                          {
                            slug: track.slug,
                            name: track.name,
                            basePath: track.latestSession.path,
                            objectId: primaryObjectId,
                            sessions: track.sessions,
                          },
                          signal
                        ),
                      staleTime: 5 * 60_000,
                    });
                    if (active) {
                      setProgramsBySlug((prev) => ({ ...prev, [track.slug]: prog }));
                    }
                  } catch (err) {
                    if (!isAbortError(err)) {
                      // Skip individual track program failures cleanly
                    }
                  }
                })
              );
            })().catch((err) => {
              if (!isAbortError(err)) {
                // Keep search modal responsive even if Zone01 API fails
              }
            })
          );

          // 3. Squads recent projects
          if (!squadsMemoryCache || squadsMemoryCache.tokenKey !== token || squadsMemoryCache.expiresAt <= Date.now()) {
            tasks.push(
              fetch(GRAPHQL_URL, {
                method: "POST",
                signal: controller.signal,
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  query: `
                    query GlobalSearchSquads {
                      group(where: { object: { type: { _eq: "project" } } }, limit: 80, order_by: { createdAt: desc }) {
                        id
                        status
                        object { name attrs }
                        members { userLogin }
                      }
                    }
                  `,
                }),
              })
                .then((res) => (res.ok ? res.json() : null))
                .then((json) => {
                  const rows = Array.isArray(json?.data?.group) ? json.data.group : [];
                  const mapped: SquadSearchInput[] = rows
                    .filter((g: any) => {
                      const name = String(g?.object?.name || "").toLowerCase();
                      return name && !name.includes("piscine") && !name.includes("quest-08-project");
                    })
                    .map((g: any) => ({
                      id: g.id,
                      projectName: g.object?.name || "Unknown Project",
                      language: g.object?.attrs?.language || "General",
                      status: g.status || "In Progress",
                      currentMembers: Math.max(1, g.members?.length || 1),
                      maxMembers: g.object?.attrs?.groupMax || 1,
                      members: Array.isArray(g.members)
                        ? g.members.map((m: any) => ({ login: m.userLogin || "" }))
                        : [],
                    }));

                  squadsMemoryCache = {
                    data: mapped,
                    expiresAt: Date.now() + LIVE_CACHE_TTL_MS,
                    tokenKey: token,
                  };
                  if (active) setSquads(mapped);
                })
                .catch((err) => {
                  if (!isAbortError(err)) {
                    // Silent fallback
                  }
                })
            );
          }
        }

        // 4. Campus live workstation occupants (silent if unauthenticated)
        if (!mapSeatsMemoryCache || mapSeatsMemoryCache.expiresAt <= Date.now()) {
          tasks.push(
            (async () => {
              const headers: Record<string, string> = { Accept: "application/json" };
              try {
                const mapToken = window.sessionStorage.getItem("nexus_map_session_token");
                if (mapToken) headers["X-Map-Session"] = mapToken;
              } catch {
                // Ignore storage restrictions
              }
              if (token) headers.Authorization = `Bearer ${token}`;

              const res = await fetch("/api/map", {
                method: "GET",
                signal: controller.signal,
                credentials: "same-origin",
                headers,
              });
              if (!res.ok) return;
              const payload = (await res.json()) as CampusMapStateResponse;
              const seats = Array.isArray(payload.seats) ? payload.seats : [];
              mapSeatsMemoryCache = {
                data: seats,
                expiresAt: Date.now() + LIVE_CACHE_TTL_MS,
              };
              if (active) setMapSeats(seats);
            })().catch((err) => {
              if (!isAbortError(err)) {
                // Silent fallback: static building & row workstations remain indexed
              }
            })
          );
        }

        await Promise.allSettled(tasks);
      } finally {
        if (active) setIsHydrating(false);
      }
    };

    void hydrate();

    return () => {
      active = false;
      unsubscribeCache();
      window.clearTimeout(focusTimer);
      controller.abort();
    };
  }, [isOpen, queryClient, syncFromQueryCache]);

  const allItems = useMemo(() => {
    return [
      ...buildPiscineSearchItems({ discovery, programsBySlug, githubIndex }),
      ...buildSquadSearchItems(squads),
      ...buildCampusMapSearchItems(mapSeats),
    ];
  }, [discovery, programsBySlug, githubIndex, squads, mapSeats]);

  const categoryCounts = useMemo(() => {
    const counts: Record<GlobalSearchCategory, number> = {
      all: allItems.length,
      subject: 0,
      exercise: 0,
      squad: 0,
      map: 0,
    };
    for (const item of allItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [allItems]);

  const results = useMemo(() => {
    return searchGlobalItems(allItems, query, category, 32);
  }, [allItems, query, category]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, category]);

  // Keep keyboard-selected row scrolled into view
  useEffect(() => {
    if (!listRef.current) return;
    const selectedEl = listRef.current.querySelector<HTMLElement>(
      `[data-result-index="${activeIndex}"]`
    );
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const handleSelectItem = useCallback(
    (item: GlobalSearchItem) => {
      setIsOpen(false);
      setQuery("");
      navigate(item.route);
    },
    [navigate]
  );

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setIsOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }
    if (e.key === "Enter" && results[activeIndex]) {
      e.preventDefault();
      handleSelectItem(results[activeIndex]);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="global-search-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={() => setIsOpen(false)}
          onKeyDown={handleModalKeyDown}
          className="fixed inset-0 z-[100] flex items-start justify-center px-3 sm:px-6 pt-[10vh] sm:pt-[12vh] bg-slate-950/50 dark:bg-black/65 backdrop-blur-sm"
        >
          <motion.div
            key="global-search-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Global quick search"
            data-testid="global-search-modal"
            initial={{ opacity: 0, y: -8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl border border-slate-200/90 dark:border-white/[0.12] bg-white/95 dark:bg-slate-950/95 backdrop-blur-md shadow-2xl overflow-hidden flex flex-col max-h-[76vh]"
          >
            {/* Search Input Header */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08]">
              <Search
                size={18}
                aria-hidden="true"
                className="text-slate-400 dark:text-slate-500 shrink-0"
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                data-testid="global-search-input"
                aria-label="Search Piscine subjects, exercises, squads, and campus map"
                placeholder="Search subjects, exercises, squads, or seats (e.g. z1r19s6)..."
                className="flex-1 min-w-0 bg-transparent text-sm sm:text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
              />
              {isHydrating && (
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                  <Loader2 size={12} aria-hidden="true" className="animate-spin" />
                  <span>Syncing</span>
                </span>
              )}
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close global search"
                className="px-2 py-1 rounded-md border border-slate-200/80 dark:border-white/10 bg-slate-100/70 dark:bg-white/[0.05] text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                ESC
              </button>
            </div>

            {/* Category Filter Tabs */}
            <div
              role="tablist"
              aria-label="Search categories"
              className="flex items-center gap-1 px-3 py-2 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] overflow-x-auto"
            >
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.id;
                const count = categoryCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`global-search-tab-${tab.id}`}
                    onClick={() => setCategory(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? "bg-slate-900 text-white dark:bg-white/15 dark:text-white"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={
                        active
                          ? "text-white/75 dark:text-slate-300"
                          : "text-slate-400 dark:text-slate-500"
                      }
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Results List */}
            <div
              ref={listRef}
              role="listbox"
              aria-label="Search results"
              className="flex-1 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.05] p-1.5"
            >
              {results.length === 0 ? (
                <div
                  data-testid="global-search-empty"
                  className="py-12 px-6 text-center"
                >
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    No matching items found
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                    Try searching a Piscine track, exercise, squad project, campus row like R19, or workstation hostname like z1r19s6.
                  </p>
                  {(query || category !== "all") && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setCategory("all");
                        inputRef.current?.focus();
                      }}
                      className="mt-4 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      Reset search & filters
                    </button>
                  )}
                </div>
              ) : (
                results.map((item, idx) => {
                  const isSelected = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-testid="global-search-result"
                      data-category={item.category}
                      data-result-index={idx}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-slate-100/90 dark:bg-white/[0.08]"
                          : "hover:bg-slate-100/60 dark:hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] flex items-center justify-center shrink-0">
                          {renderCategoryIcon(item.category)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                            <span>{CATEGORY_LABEL[item.category]}</span>
                            {item.subtitle && (
                              <>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span>{item.subtitle}</span>
                              </>
                            )}
                            {item.meta && (
                              <>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300 dark:text-slate-700">
                                  ·
                                </span>
                                <span>{item.meta}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {isSelected && (
                        <CornerDownLeft
                          size={14}
                          aria-hidden="true"
                          className="text-slate-400 dark:text-slate-500 shrink-0"
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Hints */}
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              <div className="flex items-center gap-3 truncate">
                <span>↑↓ Navigate</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span>Enter Open</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span>Esc Close</span>
              </div>
              <span className="whitespace-nowrap shrink-0">
                {results.length} {results.length === 1 ? "result" : "results"}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
