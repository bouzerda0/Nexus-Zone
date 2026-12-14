import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { ExternalLink, ShieldCheck, X } from "lucide-react";
import { getAllBuildingSeatIds, getRowsByZone } from "@/config/campusLayout";
import type { BuildingNumber, SeatPresence } from "@contracts/nexus-map";
import { SeatRow } from "./SeatRow";
import { SeatTile } from "./SeatTile";
import { getSeatAvatarGradient, getSeatInitials } from "./seat-helpers";

interface CampusFloorplanProps {
  building: BuildingNumber;
  seats: SeatPresence[];
  searchQuery: string;
  auditorsOnly: boolean;
}

interface SelectedSeatState {
  seat: SeatPresence;
  left: number;
  top: number;
  placeBelow: boolean;
}

function formatSeatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Active now";
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function CampusFloorplan({
  building,
  seats,
  searchQuery,
  auditorsOnly,
}: CampusFloorplanProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<SelectedSeatState | null>(null);
  const [popoverImgFailed, setPopoverImgFailed] = useState(false);

  const seatsById = useMemo(() => {
    const map = new Map<string, SeatPresence>();
    for (const seat of seats) {
      map.set(seat.seatId, seat);
    }
    return map;
  }, [seats]);

  const configuredSeatIds = useMemo(
    () => new Set(getAllBuildingSeatIds(building)),
    [building]
  );

  const unmappedSeats = useMemo(
    () => seats.filter((seat) => !configuredSeatIds.has(seat.seatId)),
    [seats, configuredSeatIds]
  );

  // Clear popover when switching buildings
  useEffect(() => {
    setSelected(null);
  }, [building]);

  const handleSelectSeat = useCallback(
    (seat: SeatPresence, rect: DOMRect) => {
      setPopoverImgFailed(false);
      setSelected((prev) => {
        if (prev?.seat.seatId === seat.seatId) {
          return null;
        }
        const popoverWidth = 264;
        const clampedLeft = Math.max(
          16,
          Math.min(
            window.innerWidth - popoverWidth - 16,
            rect.left + rect.width / 2 - popoverWidth / 2
          )
        );
        const placeBelow = rect.top < 165;
        const top = placeBelow ? rect.bottom + 10 : rect.top - 10;
        return {
          seat,
          left: clampedLeft,
          top,
          placeBelow,
        };
      });
    },
    []
  );

  // Close popover on Escape, outside click, or window scroll
  useEffect(() => {
    if (!selected) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest(`[data-seat-id="${selected.seat.seatId}"]`)) return;
      setSelected(null);
    };

    window.addEventListener("keydown", handleKey);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [selected]);

  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !scrollContainerRef.current) return;

    const isPureRowQuery = /^r\d{1,2}$/.test(q);
    const firstMatch = seats.find((s) => {
      if (auditorsOnly && !s.isAuditor) return false;
      const rowLower = s.row.toLowerCase();
      const seatLower = s.seatId.toLowerCase();
      const locationMatch = isPureRowQuery
        ? rowLower === q
        : seatLower.includes(q) || rowLower === q || `z${s.building}${rowLower}` === q;
      return (
        locationMatch ||
        s.login.toLowerCase().includes(q) ||
        s.fullName.toLowerCase().includes(q)
      );
    });

    const handle = window.setTimeout(() => {
      const container = scrollContainerRef.current;
      if (!container) return;

      if (firstMatch) {
        const target = container.querySelector(
          `[data-seat-id="${CSS.escape(firstMatch.seatId)}"]`
        );
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
          return;
        }
      }

      if (isPureRowQuery) {
        const rowTarget = container.querySelector(`[data-row-id="${CSS.escape(q.toUpperCase())}"]`);
        rowTarget?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    }, 120);

    return () => window.clearTimeout(handle);
  }, [searchQuery, auditorsOnly, seats, building]);

  const popoverNode =
    selected && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={`Student details for ${selected.seat.fullName}`}
            data-testid="seat-detail-popover"
            style={{
              position: "fixed",
              left: `${selected.left}px`,
              top: `${selected.top}px`,
              transform: selected.placeBelow ? "translateY(0)" : "translateY(-100%)",
              zIndex: 60,
            }}
            className="w-[264px] p-3.5 rounded-xl bg-white/95 dark:bg-slate-950/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl text-slate-900 dark:text-slate-100"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-white/15">
                {selected.seat.avatarUrl && !popoverImgFailed ? (
                  <img
                    src={selected.seat.avatarUrl}
                    alt={selected.seat.fullName}
                    referrerPolicy="no-referrer"
                    onError={() => setPopoverImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    style={{
                      background: getSeatAvatarGradient(
                        selected.seat.login,
                        selected.seat.isAuditor
                      ),
                    }}
                    className="w-full h-full flex items-center justify-center text-sm font-semibold text-white"
                  >
                    {getSeatInitials(selected.seat.fullName, selected.seat.login)}
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {selected.seat.fullName}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Close student details"
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                  @{selected.seat.login} · {selected.seat.seatId}
                </p>

                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    {selected.seat.row} · Seat {selected.seat.position}
                  </span>
                  {selected.seat.isAuditor && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck size={11} aria-hidden="true" />
                        Auditor
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                Active {formatSeatTimestamp(selected.seat.updatedAt)}
              </span>
              <Link
                to={`/profile/${encodeURIComponent(selected.seat.login)}`}
                className="inline-flex items-center gap-1 font-medium text-cyan-600 dark:text-cyan-400 hover:text-cyan-500 transition-colors no-underline"
              >
                <span>Profile</span>
                <ExternalLink size={12} aria-hidden="true" />
              </Link>
            </div>
          </div>,
          document.body
        )
      : null;

  if (building === 2) {
    const b2North = getRowsByZone(2, "b2-north");
    const b2South = getRowsByZone(2, "b2-south");

    return (
      <>
        <div
          ref={scrollContainerRef}
          className="w-full overflow-x-auto pb-2"
          data-testid="floorplan-scroll-container"
        >
          <div
            className="w-max min-w-full mx-auto flex flex-col items-start md:items-center gap-6 py-4 px-2 sm:px-4"
            data-testid="building-2-floorplan"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10 w-full max-w-[780px] justify-items-start md:justify-items-center">
              <section aria-label="Building 2 North Wing" className="space-y-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 text-left md:text-center">
                  North Wing
                </p>
                <div className="flex flex-col gap-3">
                  {b2North.map((row) => (
                    <SeatRow
                      key={row.id}
                      building={2}
                      row={row}
                      seatsById={seatsById}
                      searchQuery={searchQuery}
                      auditorsOnly={auditorsOnly}
                      selectedSeatId={selected?.seat.seatId ?? null}
                      onSelectSeat={handleSelectSeat}
                      labelSide="left"
                    />
                  ))}
                </div>
              </section>

              <section aria-label="Building 2 South Wing" className="space-y-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 text-left md:text-center">
                  South Wing
                </p>
                <div className="flex flex-col gap-3">
                  {b2South.map((row) => (
                    <SeatRow
                      key={row.id}
                      building={2}
                      row={row}
                      seatsById={seatsById}
                      searchQuery={searchQuery}
                      auditorsOnly={auditorsOnly}
                      selectedSeatId={selected?.seat.seatId ?? null}
                      onSelectSeat={handleSelectSeat}
                      labelSide="right"
                    />
                  ))}
                </div>
              </section>
            </div>

            {unmappedSeats.length > 0 && (
              <section
                aria-label="Other / Unmapped Online Seats"
                data-testid="unmapped-seats-section"
                className="w-full max-w-[780px] pt-4 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5"
              >
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Other / Unmapped Online Seats ({unmappedSeats.length})
                </p>
                <div className="flex flex-wrap gap-1.5 p-2 rounded-lg border border-slate-300/60 dark:border-white/[0.06] bg-white/45 dark:bg-slate-950/55">
                  {unmappedSeats.map((seat) => {
                    const q = searchQuery.trim().toLowerCase();
                    const hasSearch = q.length > 0;
                    const isSearchMatch =
                      hasSearch &&
                      (seat.login.toLowerCase().includes(q) ||
                        seat.fullName.toLowerCase().includes(q) ||
                        seat.seatId.toLowerCase().includes(q));
                    const failsAuditorFilter = auditorsOnly && !seat.isAuditor;
                    const failsSearchFilter = hasSearch && !isSearchMatch;
                    return (
                      <SeatTile
                        key={seat.seatId}
                        seatId={seat.seatId}
                        rowLabel={seat.row}
                        position={seat.position}
                        seat={seat}
                        dimmed={failsAuditorFilter || failsSearchFilter}
                        highlighted={hasSearch && isSearchMatch && !failsAuditorFilter}
                        isSelected={selected?.seat.seatId === seat.seatId}
                        onSelectSeat={handleSelectSeat}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
        {popoverNode}
      </>
    );
  }

  const topRightRows = getRowsByZone(1, "top-right-vertical");
  const midLeftRows = getRowsByZone(1, "mid-left-horizontal");
  const midRightRows = getRowsByZone(1, "mid-right-horizontal");
  const bottomCenterRows = getRowsByZone(1, "bottom-center-vertical");

  return (
    <>
      <div
        ref={scrollContainerRef}
        className="w-full overflow-x-auto pb-2"
        data-testid="floorplan-scroll-container"
      >
        <div
          className="min-w-[820px] max-w-[960px] mx-auto flex flex-col gap-8 py-4 px-4"
          data-testid="building-1-floorplan"
        >
          {/* Top Band: Open West Zone + Top-Right Vertical Block (R6..R10) */}
          <div className="grid grid-cols-12 gap-6 items-end">
            <div className="col-span-5 flex flex-col justify-end pb-2 pl-8">
              <div className="border-l border-slate-300/60 dark:border-white/10 pl-4 py-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Cluster Access & Commons
                </p>
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                  Main stairwell & lounge corridor
                </p>
              </div>
            </div>

            <section
              aria-label="Rows R6 through R10"
              className="col-span-7 flex items-end justify-end gap-3.5"
            >
              {topRightRows.map((row) => (
                <SeatRow
                  key={row.id}
                  building={1}
                  row={row}
                  seatsById={seatsById}
                  searchQuery={searchQuery}
                  auditorsOnly={auditorsOnly}
                  selectedSeatId={selected?.seat.seatId ?? null}
                  onSelectSeat={handleSelectSeat}
                  labelSide="top"
                />
              ))}
            </section>
          </div>

          {/* Middle Band: Middle-Left (R5 down to R1) + Central Aisle + Middle-Right (R11 down to R16) */}
          <div className="grid grid-cols-12 gap-6 items-start">
            <section
              aria-label="Rows R5 down to R1"
              className="col-span-6 flex flex-col items-start gap-3"
            >
              {midLeftRows.map((row) => (
                <SeatRow
                  key={row.id}
                  building={1}
                  row={row}
                  seatsById={seatsById}
                  searchQuery={searchQuery}
                  auditorsOnly={auditorsOnly}
                  selectedSeatId={selected?.seat.seatId ?? null}
                  onSelectSeat={handleSelectSeat}
                  labelSide="left"
                />
              ))}
            </section>

            <section
              aria-label="Rows R11 down to R16"
              className="col-span-6 flex flex-col items-end gap-3"
            >
              {midRightRows.map((row) => (
                <SeatRow
                  key={row.id}
                  building={1}
                  row={row}
                  seatsById={seatsById}
                  searchQuery={searchQuery}
                  auditorsOnly={auditorsOnly}
                  selectedSeatId={selected?.seat.seatId ?? null}
                  onSelectSeat={handleSelectSeat}
                  labelSide="right"
                />
              ))}
            </section>
          </div>

          {/* Bottom Band: Bottom-Center Vertical Block (R19 shorter left, R18 & R17 taller right) */}
          <section
            aria-label="Rows R19, R18, and R17"
            className="flex items-start justify-center gap-4 pt-2"
          >
            {bottomCenterRows.map((row) => (
              <SeatRow
                key={row.id}
                building={1}
                row={row}
                seatsById={seatsById}
                searchQuery={searchQuery}
                auditorsOnly={auditorsOnly}
                selectedSeatId={selected?.seat.seatId ?? null}
                onSelectSeat={handleSelectSeat}
                labelSide="top"
              />
            ))}
          </section>

          {unmappedSeats.length > 0 && (
            <section
              aria-label="Other / Unmapped Online Seats"
              data-testid="unmapped-seats-section"
              className="pt-4 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5"
            >
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Other / Unmapped Online Seats ({unmappedSeats.length})
              </p>
              <div className="flex flex-wrap gap-1.5 p-2 rounded-lg border border-slate-300/60 dark:border-white/[0.06] bg-white/45 dark:bg-slate-950/55">
                {unmappedSeats.map((seat) => {
                  const q = searchQuery.trim().toLowerCase();
                  const hasSearch = q.length > 0;
                  const isSearchMatch =
                    hasSearch &&
                    (seat.login.toLowerCase().includes(q) ||
                      seat.fullName.toLowerCase().includes(q) ||
                      seat.seatId.toLowerCase().includes(q));
                  const failsAuditorFilter = auditorsOnly && !seat.isAuditor;
                  const failsSearchFilter = hasSearch && !isSearchMatch;
                  return (
                    <SeatTile
                      key={seat.seatId}
                      seatId={seat.seatId}
                      rowLabel={seat.row}
                      position={seat.position}
                      seat={seat}
                      dimmed={failsAuditorFilter || failsSearchFilter}
                      highlighted={hasSearch && isSearchMatch && !failsAuditorFilter}
                      isSelected={selected?.seat.seatId === seat.seatId}
                      onSelectSeat={handleSelectSeat}
                    />
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
      {popoverNode}
    </>
  );
}
