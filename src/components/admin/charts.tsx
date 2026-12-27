import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatNumber, type AdminOutputs } from "./format";

type Series = AdminOutputs["analytics"]["series"];

const AXIS = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };
const TOOLTIP = {
  contentStyle: {
    background: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 8,
    fontSize: 12,
  },
  itemStyle: { color: "hsl(var(--popover-foreground))" },
  labelStyle: { color: "hsl(var(--muted-foreground))" },
} as const;

const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

function bucketLabel(at: string, bucket: Series["bucket"]): string {
  return bucket === "hour" ? at.slice(11, 16) : dayLabel.format(new Date(at));
}

function LegendKey({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-0.5 w-4 rounded" style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

/** Traffic and sign-ups have different scales, so they are separate charts. */
export function TrafficChart({ series }: { series: Series }) {
  const { bucket } = series;
  const data = useMemo(
    () => series.points.map((point) => ({ ...point, label: bucketLabel(point.at, bucket) })),
    [series.points, bucket]
  );
  const shared = {
    data,
    margin: { top: 4, right: 8, bottom: 0, left: 0 },
    syncId: "traffic",
    accessibilityLayer: true,
  };
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
          <LegendKey color="var(--chart-1)" label="Page views" />
          <LegendKey color="var(--chart-2)" label="Unique visitors" />
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart {...shared}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={32} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} width={36} allowDecimals={false} />
            <Tooltip {...TOOLTIP} />
            <Line dataKey="views" name="Page views" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="visitors" name="Unique visitors" stroke="var(--chart-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div>
        <p className="mb-2 text-xs text-muted-foreground">New sign-ups</p>
        <ResponsiveContainer width="100%" height={90}>
          <BarChart {...shared}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="label" hide />
            <YAxis tickCount={3} tick={AXIS} tickLine={false} axisLine={false} width={36} allowDecimals={false} />
            <Tooltip {...TOOLTIP} cursor={{ fill: "hsl(var(--muted))" }} />
            <Bar dataKey="signups" name="New sign-ups" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show as table</summary>
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground">
              <tr>
                {["Period", "Views", "Visitors", "Sign-ups"].map((heading) => (
                  <th key={heading} className="px-3 py-1.5 font-medium">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((point) => (
                <tr key={point.at} className="border-t">
                  <td className="px-3 py-1">{point.label}</td>
                  <td className="px-3 py-1">{point.views}</td>
                  <td className="px-3 py-1">{point.visitors}</td>
                  <td className="px-3 py-1">{point.signups}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export interface RankedRow {
  key: string;
  label: string;
  value: number;
  detail?: string;
}

/** Labelled horizontal bars; plain elements, so they are visible on first paint. */
export function RankedBars({ rows, onSelect }: { rows: RankedRow[]; onSelect?: (key: string) => void }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-0.5">
      {rows.map((row) => {
        const content = (
          <>
            <span className="flex justify-between gap-3 text-sm">
              <span className="truncate">{row.label}</span>
              <span className="shrink-0 tabular-nums">
                {formatNumber(row.value)}
                {row.detail && <span className="ml-2 text-xs text-muted-foreground">{row.detail}</span>}
              </span>
            </span>
            <span className="mt-1 block h-1.5 rounded-full bg-muted">
              {row.value > 0 && (
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${Math.max(1, (row.value / max) * 100)}%`, background: "var(--chart-1)" }}
                />
              )}
            </span>
          </>
        );
        return (
          <li key={row.key}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(row.key)}
                className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {content}
              </button>
            ) : (
              <span className="block px-2 py-1.5">{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function UsageHeatmap({ cells }: { cells: AdminOutputs["analytics"]["heatmap"] }) {
  const byCell = new Map(cells.map((cell) => [`${cell.day}-${cell.hour}`, cell.views]));
  const max = Math.max(1, ...cells.map((cell) => cell.views));
  const shade = (views: number) =>
    views === 0
      ? "hsl(var(--muted) / 0.5)"
      : `color-mix(in srgb, var(--chart-1) ${Math.round(18 + (views / max) * 82)}%, hsl(var(--card)))`;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[36rem] table-fixed border-separate border-spacing-0.5 text-[11px] text-muted-foreground">
        <caption className="sr-only">Page views by weekday and hour, Morocco time</caption>
        <thead>
          <tr>
            <th className="w-9" />
            {Array.from({ length: 24 }, (_, hour) => (
              <th key={hour} scope="col" className="font-normal tabular-nums">
                {hour % 3 === 0 ? hour : <span className="sr-only">{hour}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((day, index) => (
            <tr key={day}>
              <th scope="row" className="text-left font-normal">{day}</th>
              {Array.from({ length: 24 }, (_, hour) => {
                const views = byCell.get(`${index + 1}-${hour}`) ?? 0;
                return (
                  <td
                    key={hour}
                    title={`${day} ${String(hour).padStart(2, "0")}:00, ${views} views`}
                    className="h-6 rounded-sm"
                    style={{ background: shade(views) }}
                  >
                    <span className="sr-only">{views}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
        0
        {[0, 0.25, 0.5, 0.75, 1].map((step) => (
          <span key={step} className="size-3 rounded-sm" style={{ background: shade(step * max) }} aria-hidden />
        ))}
        <span className="tabular-nums">{max} views</span>
      </div>
    </div>
  );
}
