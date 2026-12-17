import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Info, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import {
  PiscineGlassCard,
  PiscinePageShell,
} from "@/components/piscine/PiscineUI";
import { getBuildingLayout } from "@/config/campusLayout";
import { useLiveMap } from "@/hooks/useLiveMap";
import { CampusFloorplan } from "@/components/map/CampusFloorplan";
import type { BuildingNumber } from "@contracts/nexus-map";

export default function CampusMap() {
  const [searchParams] = useSearchParams();
  const paramBuilding = searchParams.get("building") === "2" ? 2 : 1;
  const paramQuery = searchParams.get("q") || "";

  const [building, setBuilding] = useState<BuildingNumber>(paramBuilding);
  const [searchQuery, setSearchQuery] = useState(paramQuery);
  const [auditorsOnly, setAuditorsOnly] = useState(false);
  const [extensionInfoOpen, setExtensionInfoOpen] = useState(false);
  const extensionInfoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bParam = searchParams.get("building");
    if (bParam === "1" || bParam === "2") {
      setBuilding(Number(bParam) as BuildingNumber);
    }
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setSearchQuery(qParam);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!extensionInfoOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        extensionInfoRef.current &&
        !extensionInfoRef.current.contains(e.target as Node)
      ) {
        setExtensionInfoOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExtensionInfoOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [extensionInfoOpen]);

  const {
    seats,
    totalSeats,
    onlineCount,
    auditorCount,
    syncedBy,
    connectionStatus,
    isLoading,
    isRefreshing,
    isError,
    errorMessage,
    lastUpdatedLabel,
    refresh,
  } = useLiveMap(building);

  const layout = getBuildingLayout(building);

  const visibleMatchCount = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const isPureRowQuery = /^r\d{1,2}$/.test(q);
    return seats.filter((s) => {
      if (auditorsOnly && !s.isAuditor) return false;
      if (!q) return true;
      const rowLower = s.row.toLowerCase();
      const locationMatch = isPureRowQuery
        ? rowLower === q
        : s.seatId.toLowerCase().includes(q) ||
          rowLower === q ||
          `z${s.building}${rowLower}` === q;
      return (
        locationMatch ||
        s.login.toLowerCase().includes(q) ||
        s.fullName.toLowerCase().includes(q)
      );
    }).length;
  }, [seats, searchQuery, auditorsOnly]);

  const hasActiveFilter = searchQuery.trim().length > 0 || auditorsOnly;

  const isLive = connectionStatus === "live";
  const isOffline = connectionStatus === "offline";
  const statusPillText = isLive
    ? `Live • ${lastUpdatedLabel}`
    : connectionStatus === "connecting"
      ? "Connecting..."
      : connectionStatus === "stale"
        ? "Stale"
        : "Offline";

  const badgeStyleClass = isLive
    ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
    : isOffline
      ? "bg-slate-500/10 border-slate-400/35 text-slate-600 dark:text-slate-300"
      : "bg-amber-500/10 border-amber-500/35 text-amber-700 dark:text-amber-300";

  const dotStyleClass = isLive
    ? "bg-emerald-500 animate-pulse"
    : isOffline
      ? "bg-slate-400 dark:bg-slate-500"
      : "bg-amber-500 animate-pulse";

  return (
    <PiscinePageShell>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Nexus Map
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Real-time Zone01 Oujda workstation occupancy across Building 01 and Building 02.
          </p>
        </div>

        <div className="relative flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          <span
            data-testid="map-connection-status"
            data-status={connectionStatus}
            title={lastUpdatedLabel}
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${badgeStyleClass}`}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${dotStyleClass}`}
            />
            <span>{statusPillText}</span>
          </span>

          <button
            type="button"
            onClick={() => void refresh()}
            disabled={isRefreshing}
            aria-label="Refresh campus map"
            data-testid="map-manual-refresh"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-slate-200/80 dark:border-white/10 bg-white/75 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-cyan-500/45 hover:text-cyan-600 dark:hover:text-cyan-400 disabled:opacity-45 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              size={12}
              aria-hidden="true"
              className={isRefreshing ? "animate-spin" : ""}
            />
            <span>Refresh</span>
          </button>

          <div ref={extensionInfoRef} className="sm:relative">
            <button
              type="button"
              onClick={() => setExtensionInfoOpen((prev) => !prev)}
              aria-expanded={extensionInfoOpen}
              aria-controls="auto-sync-extension-info"
              data-testid="auto-sync-info-trigger"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-slate-200/80 dark:border-white/10 bg-white/75 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-cyan-500/45 hover:text-cyan-600 dark:hover:text-cyan-400 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Info size={12} aria-hidden="true" />
              <span>Auto-Sync Extension</span>
            </button>

            {extensionInfoOpen && (
              <div
                id="auto-sync-extension-info"
                role="dialog"
                aria-label="Auto-Sync Extension details"
                data-testid="auto-sync-info-popover"
                className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] z-30 rounded-xl border border-slate-200/90 dark:border-white/12 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-xl p-3.5 text-left"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Auto-Sync Extension
                  </p>
                  <button
                    type="button"
                    onClick={() => setExtensionInfoOpen(false)}
                    aria-label="Close extension info"
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                  The map updates automatically whenever a student with the extension visits{" "}
                  <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400">
                    profile.zone01oujda.ma
                  </span>
                  .
                </p>
                {lastUpdatedLabel !== "No sync yet" && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
                    {lastUpdatedLabel}
                    {syncedBy ? ` · via ${syncedBy}` : ""}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mb-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.08] pb-4">
        <div
          role="tablist"
          aria-label="Campus building selector"
          className="flex items-center gap-6 shrink-0"
        >
          {([1, 2] as const).map((b) => {
            const active = building === b;
            return (
              <button
                key={b}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setBuilding(b)}
                className={`relative pb-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 border-b-2 ${
                  active
                    ? "border-cyan-500 text-slate-900 dark:text-white"
                    : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                Building 0{b}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:flex-initial min-w-[210px] sm:w-64">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, row, or seat..."
              aria-label="Search student, row, or workstation seat"
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-white/75 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-cyan-500/70 focus:ring-2 focus:ring-cyan-500/15 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear student search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            aria-pressed={auditorsOnly}
            onClick={() => setAuditorsOnly((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              auditorsOnly
                ? "bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300"
                : "bg-white/70 dark:bg-slate-900/60 border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-emerald-500/35"
            }`}
          >
            <ShieldCheck
              size={14}
              aria-hidden="true"
              className={auditorsOnly ? "text-emerald-500" : "text-slate-400"}
            />
            <span>Auditors ({auditorCount})</span>
          </button>
        </div>
      </div>

      <PiscineGlassCard className="p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-200/70 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
              {layout.name}
            </h2>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span
              data-testid="online-users-counter"
              className="text-xs sm:text-sm font-medium text-cyan-700 dark:text-cyan-400 tabular-nums"
            >
              Online users {onlineCount}/{totalSeats}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-[3px] ring-2 ring-violet-500/80 bg-violet-500/30 inline-block"
              />
              <span>Student</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-[3px] ring-2 ring-emerald-400 bg-emerald-500/30 inline-block"
              />
              <span>Auditor</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-[3px] border border-slate-300 dark:border-white/20 bg-slate-200/60 dark:bg-slate-900/60 inline-block"
              />
              <span>Available</span>
            </span>
          </div>
        </div>

        {!isLoading && !isError && hasActiveFilter && visibleMatchCount === 0 && (
          <div className="mb-4 px-4 py-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span>
              No seated students matched your current filter in {layout.name}.
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setAuditorsOnly(false);
              }}
              className="font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        )}

        {isLoading ? (
          <div
            data-testid="map-loading-skeleton"
            className="py-12 grid grid-cols-6 sm:grid-cols-12 gap-2 max-w-[780px] mx-auto"
          >
            {Array.from({ length: 48 }, (_, i) => (
              <div
                key={i}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-[5px] bg-slate-200/70 dark:bg-white/[0.06] animate-pulse"
              />
            ))}
          </div>
        ) : isError ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
              {errorMessage || "Unable to load campus seating snapshot."}
            </p>
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors cursor-pointer"
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <CampusFloorplan
            building={building}
            seats={seats}
            searchQuery={searchQuery}
            auditorsOnly={auditorsOnly}
          />
        )}
      </PiscineGlassCard>
    </PiscinePageShell>
  );
}
