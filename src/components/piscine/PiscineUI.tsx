import type { ReactNode } from "react";
import { Link } from "react-router";
import { MotionConfig, motion, type HTMLMotionProps } from "framer-motion";
import { CheckCircle2, CircleDot, XCircle } from "lucide-react";
import { getPiscineNodeTypeTheme } from "./piscine-format";

export const PISCINE_SURFACE =
  "rounded-2xl bg-white/70 dark:bg-slate-900/45 backdrop-blur-xl border border-slate-200/80 dark:border-white/[0.09] shadow-[0_8px_32px_rgba(15,23,42,0.06)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.32)] transition-colors duration-200";

export const PISCINE_SUBSURFACE =
  "rounded-xl bg-white/50 dark:bg-slate-950/35 backdrop-blur-md border border-slate-200/70 dark:border-white/[0.07]";

export const PISCINE_INPUT =
  "w-full rounded-xl bg-white/65 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200/80 dark:border-white/10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all duration-200 focus:border-cyan-500/70 focus:ring-2 focus:ring-cyan-500/15";

export const PISCINE_SELECT =
  "rounded-xl bg-white/65 dark:bg-slate-900/55 backdrop-blur-xl border border-slate-200/80 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-slate-100 outline-none transition-all duration-200 focus:border-cyan-500/70 focus:ring-2 focus:ring-cyan-500/15";

export const PISCINE_BTN_SECONDARY =
  "inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium bg-white/65 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-white/90 dark:hover:bg-slate-800/70 hover:border-slate-300 dark:hover:border-white/20 transition-all duration-200 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0";

export const PISCINE_BTN_PRIMARY =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-semibold bg-cyan-600 hover:bg-cyan-500 active:scale-[0.985] text-white shadow-[0_4px_16px_rgba(8,145,178,0.22)] hover:shadow-[0_6px_22px_rgba(6,182,212,0.3)] transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0";

export const PISCINE_EASE = [0.16, 1, 0.3, 1] as const;

const PISCINE_SURFACE_BASE =
  "rounded-2xl bg-white/70 dark:bg-slate-900/45 backdrop-blur-xl shadow-[0_8px_32px_rgba(15,23,42,0.06)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.32)] transition-colors duration-200";
const PISCINE_SURFACE_BORDER =
  "border border-slate-200/80 dark:border-white/[0.09]";

export function PiscineGlassCard({
  children,
  className = "",
  interactive = false,
  index = 0,
  hoverBorderClass,
  borderOverrideClass,
  ...props
}: HTMLMotionProps<"div"> & {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
  index?: number;
  hoverBorderClass?: string;
  borderOverrideClass?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        duration: 0.32,
        delay: Math.min(index, 8) * 0.045,
        ease: PISCINE_EASE,
      }}
      whileHover={interactive ? { y: -5, scale: 1.012 } : undefined}
      whileTap={interactive ? { scale: 0.99 } : undefined}
      className={`group relative overflow-hidden flex flex-col ${PISCINE_SURFACE_BASE} ${
        borderOverrideClass || PISCINE_SURFACE_BORDER
      } ${
        interactive
          ? hoverBorderClass ||
            "hover:border-slate-300/90 dark:hover:border-white/20 hover:shadow-[0_14px_40px_rgba(15,23,42,0.1)] dark:hover:shadow-[0_14px_40px_rgba(0,0,0,0.45)]"
          : ""
      } ${className}`}
      {...props}
    >
      {/* Subtle glass top-edge specular sheen */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 bg-gradient-to-br from-white/50 via-transparent to-transparent dark:from-white/[0.06] dark:via-transparent dark:to-transparent transition-opacity duration-500 ${
          interactive ? "opacity-40 group-hover:opacity-100" : "opacity-50"
        }`}
      />
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">{children}</div>
    </motion.div>
  );
}

export function PiscinePageShell({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`min-h-screen w-full overflow-x-clip px-4 sm:px-6 py-6 md:py-8 max-w-[1220px] mx-auto antialiased ${className}`}
        style={{
          fontFamily: "'Plus Jakarta Sans', 'Geist', system-ui, -apple-system, sans-serif",
        }}
      >
        {children}
      </div>
    </MotionConfig>
  );
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
  capitalize?: boolean;
}

export function PiscineBreadcrumbs({
  items,
  actions,
}: {
  items: BreadcrumbItem[];
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 flex-wrap text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5 min-w-0">
              {idx > 0 && (
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  /
                </span>
              )}
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors no-underline truncate max-w-[200px] ${
                    item.capitalize ? "capitalize" : ""
                  }`}
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={`truncate max-w-[260px] ${
                    isLast
                      ? "font-medium text-slate-900 dark:text-slate-100"
                      : ""
                  } ${item.capitalize ? "capitalize" : ""}`}
                >
                  {item.label}
                </span>
              )}
            </span>
          );
        })}
      </nav>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function PiscineSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string; count?: number; icon?: ReactNode }>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex items-center p-1 rounded-xl bg-white/55 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200/80 dark:border-white/10 max-w-full overflow-x-auto"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
              active
                ? "bg-white dark:bg-white/10 text-slate-900 dark:text-white shadow-sm border border-slate-200/80 dark:border-white/15"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === "number" && (
              <span
                className={`tabular-nums text-[11px] ${
                  active
                    ? "text-cyan-600 dark:text-cyan-400"
                    : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PiscineStatStrip({
  items,
  columnsClass = "grid-cols-2 sm:grid-cols-4",
}: {
  items: Array<{ label: string; value: string; hint?: string }>;
  columnsClass?: string;
}) {
  return (
    <PiscineGlassCard className="overflow-hidden">
      <div
        className={`grid ${columnsClass} divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/[0.08]`}
      >
        {items.map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {item.label}
            </p>
            <p className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums truncate">
              {item.value}
            </p>
            {item.hint && (
              <p className="text-xs text-slate-500 dark:text-slate-500 mt-0.5 truncate">
                {item.hint}
              </p>
            )}
          </div>
        ))}
      </div>
    </PiscineGlassCard>
  );
}

export function PiscineStatusIndicator({
  status,
  grade,
  attempts,
}: {
  status: "validated" | "failed" | "in_progress" | "not_attempted" | "unknown";
  grade?: number | null;
  attempts?: number;
}) {
  switch (status) {
    case "validated":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap tabular-nums">
          <CheckCircle2 size={13} aria-hidden="true" />
          <span>
            Validated
            {grade !== null && grade !== undefined
              ? ` · ${Math.round(grade * 100)}%`
              : ""}
          </span>
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap tabular-nums">
          <XCircle size={13} aria-hidden="true" />
          <span>
            Needs Retry
            {attempts && attempts > 0 ? ` · ${attempts}` : ""}
          </span>
        </span>
      );
    case "in_progress":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
          <CircleDot size={13} aria-hidden="true" />
          <span>In progress</span>
        </span>
      );
    default:
      return null;
  }
}

export function PiscineTypeLabel({
  type,
  showIcon = true,
}: {
  type: string;
  showIcon?: boolean;
}) {
  const theme = getPiscineNodeTypeTheme(type);
  const Icon = theme.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${theme.pillClass}`}
    >
      {showIcon && <Icon size={11} aria-hidden="true" className="shrink-0" />}
      <span>{theme.label}</span>
    </span>
  );
}
