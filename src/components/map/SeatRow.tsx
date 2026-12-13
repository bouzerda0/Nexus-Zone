import { buildSeatId, type CampusRowSpec } from "@/config/campusLayout";
import type { BuildingNumber, SeatPresence } from "@contracts/nexus-map";
import { SeatTile } from "./SeatTile";

interface SeatRowProps {
  building: BuildingNumber;
  row: CampusRowSpec;
  seatsById: ReadonlyMap<string, SeatPresence>;
  searchQuery: string;
  auditorsOnly: boolean;
  selectedSeatId: string | null;
  onSelectSeat: (seat: SeatPresence, anchorRect: DOMRect) => void;
  labelSide?: "left" | "right" | "top";
}

function matchesSearch(
  seatId: string,
  rowId: string,
  building: BuildingNumber,
  seat: SeatPresence | undefined,
  q: string
): boolean {
  if (!q) return false;
  const rowLower = rowId.toLowerCase();
  const seatLower = seatId.toLowerCase();
  const isPureRowQuery = /^r\d{1,2}$/.test(q);
  const matchesPhysicalLocation = isPureRowQuery
    ? rowLower === q
    : seatLower.includes(q) || rowLower === q || `z${building}${rowLower}` === q;

  if (matchesPhysicalLocation) return true;
  if (!seat) return false;
  return (
    seat.login.toLowerCase().includes(q) ||
    seat.fullName.toLowerCase().includes(q)
  );
}

export function SeatRow({
  building,
  row,
  seatsById,
  searchQuery,
  auditorsOnly,
  selectedSeatId,
  onSelectSeat,
  labelSide,
}: SeatRowProps) {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasSearch = normalizedQuery.length > 0;
  const effectiveLabelSide =
    labelSide ?? (row.orientation === "vertical" ? "top" : "left");

  const positions = Array.from({ length: row.seatCount }, (_, idx) => idx + 1);

  const labelEl = (
    <span className="font-mono text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 tabular-nums select-none shrink-0">
      {row.label}
    </span>
  );

  const gridEl = (
    <div
      style={{
        gridTemplateColumns: `repeat(${row.cols}, minmax(0, auto))`,
      }}
      className="grid gap-1.5 p-1.5 rounded-lg border border-slate-300/60 dark:border-white/[0.06] bg-white/45 dark:bg-slate-950/55"
    >
      {positions.map((pos) => {
        const seatId = buildSeatId(building, row.id, pos);
        const occupant = seatsById.get(seatId);

        const isSearchMatch = matchesSearch(
          seatId,
          row.id,
          building,
          occupant,
          normalizedQuery
        );
        const failsAuditorFilter =
          auditorsOnly && (!occupant || !occupant.isAuditor);
        const failsSearchFilter = hasSearch && !isSearchMatch;

        const dimmed = failsAuditorFilter || failsSearchFilter;
        const highlighted = hasSearch && isSearchMatch && !failsAuditorFilter;

        return (
          <SeatTile
            key={seatId}
            seatId={seatId}
            rowLabel={row.label}
            position={pos}
            seat={occupant}
            dimmed={dimmed}
            highlighted={highlighted}
            isSelected={selectedSeatId === seatId}
            onSelectSeat={onSelectSeat}
          />
        );
      })}
    </div>
  );

  if (effectiveLabelSide === "top") {
    return (
      <div
        className="flex flex-col items-center gap-1.5"
        data-row-id={row.id}
      >
        {labelEl}
        {gridEl}
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-2.5"
      data-row-id={row.id}
    >
      {effectiveLabelSide === "left" && (
        <div className="w-7 text-right">{labelEl}</div>
      )}
      {gridEl}
      {effectiveLabelSide === "right" && (
        <div className="w-7 text-left">{labelEl}</div>
      )}
    </div>
  );
}
