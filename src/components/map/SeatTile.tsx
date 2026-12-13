import { useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Monitor, ShieldCheck } from "lucide-react";
import type { SeatPresence } from "@contracts/nexus-map";
import { getSeatAvatarGradient, getSeatInitials } from "./seat-helpers";

interface SeatTileProps {
  seatId: string;
  rowLabel: string;
  position: number;
  seat?: SeatPresence;
  dimmed: boolean;
  highlighted: boolean;
  isSelected: boolean;
  onSelectSeat: (seat: SeatPresence, anchorRect: DOMRect) => void;
}

export function SeatTile({
  seatId,
  rowLabel,
  position,
  seat,
  dimmed,
  highlighted,
  isSelected,
  onSelectSeat,
}: SeatTileProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = seat ? getSeatInitials(seat.fullName, seat.login) : "";
  const showPhoto = Boolean(seat?.avatarUrl) && !imgFailed;

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (seat) {
      onSelectSeat(seat, e.currentTarget.getBoundingClientRect());
    }
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      {!seat ? (
        <motion.button
          key={`empty-${seatId}`}
          type="button"
          data-seat-id={seatId}
          data-occupied="false"
          data-highlighted={highlighted ? "true" : "false"}
          title={seatId}
          aria-label={`Workstation ${seatId}, ${rowLabel} Seat ${position}, Available`}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: dimmed ? 0.2 : 1, scale: highlighted ? 1.08 : 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className={`group relative w-8 h-8 sm:w-9 sm:h-9 rounded-[5px] border transition-colors duration-150 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
            highlighted
              ? "z-20 border-amber-400 bg-amber-500/15 ring-[2px] ring-amber-400/90 shadow-[0_0_14px_rgba(251,191,36,0.45)]"
              : "border-slate-300/75 dark:border-white/10 bg-slate-200/55 dark:bg-white/[0.03] hover:border-slate-400 dark:hover:border-white/25"
          }`}
        >
          <Monitor
            size={12}
            aria-hidden="true"
            className={
              highlighted
                ? "text-amber-500 dark:text-amber-300 transition-colors"
                : "text-slate-400/55 dark:text-slate-600/70 group-hover:text-slate-600 dark:group-hover:text-slate-400 transition-colors"
            }
          />
        </motion.button>
      ) : (
        <motion.button
          key={`occ-${seatId}-${seat.login}`}
          type="button"
          data-seat-id={seatId}
          data-occupied="true"
          data-login={seat.login}
          data-auditor={seat.isAuditor ? "true" : "false"}
          aria-expanded={isSelected}
          aria-haspopup="dialog"
          onClick={handleClick}
          initial={{ opacity: 0, scale: 0.82 }}
          animate={{ opacity: dimmed ? 0.2 : 1, scale: highlighted ? 1.1 : 1 }}
          exit={{ opacity: 0, scale: 0.82 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          title={`${seat.fullName} (@${seat.login}) · ${seat.seatId}${
            seat.isAuditor ? " · Auditor" : ""
          }`}
          aria-label={`${seat.fullName} (${seat.login}) at ${seat.seatId}${
            seat.isAuditor ? ", Auditor" : ""
          }`}
          className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-[5px] cursor-pointer transition-shadow duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            highlighted
              ? "z-20 ring-[2.5px] ring-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.55)]"
              : isSelected
              ? "z-20 ring-[2.5px] ring-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.45)]"
              : seat.isAuditor
              ? "ring-2 ring-emerald-400/90 shadow-[0_0_12px_rgba(16,185,129,0.35)] hover:ring-emerald-300"
              : "ring-2 ring-violet-500/80 shadow-[0_0_10px_rgba(139,92,246,0.3)] hover:ring-violet-400"
          }`}
        >
          {showPhoto ? (
            <img
              src={seat.avatarUrl}
              alt={seat.fullName}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover rounded-[4px] block"
            />
          ) : (
            <span
              style={{ background: getSeatAvatarGradient(seat.login, seat.isAuditor) }}
              className="w-full h-full rounded-[4px] flex items-center justify-center text-[11px] font-semibold tracking-tight text-white select-none"
            >
              {initials}
            </span>
          )}

          {seat.isAuditor && (
            <span
              aria-hidden="true"
              className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 text-slate-950 border border-slate-950 flex items-center justify-center shadow-sm"
            >
              <ShieldCheck size={9} strokeWidth={2.75} />
            </span>
          )}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
