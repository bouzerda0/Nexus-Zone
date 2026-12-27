import { CircleAlert, Download, Info, MessageSquare, RefreshCw, ScrollText, TriangleAlert, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import { ActivityFeed } from "./ActivityFeed";
import { RankedBars, TrafficChart } from "./charts";
import { formatAgo, formatNumber, humanize, RANGE_LABELS } from "./format";
import { ExportMenu, Panel, QueryView, SourceBadge, StatTile } from "./ui";
import { useAdminParams } from "./useAdminParams";
import { useDiscordSync } from "./useDiscordSync";

const ALERT_STYLES = {
  critical: { icon: CircleAlert, className: "text-rose-500" },
  warning: { icon: TriangleAlert, className: "text-amber-500" },
  info: { icon: Info, className: "text-blue-500" },
};

function Alerts() {
  const { goTo } = useAdminParams();
  const alerts = trpc.admin.overview.alerts.useQuery();
  if (!alerts.data?.length) return null;
  return (
    <ul aria-label="Alerts" className="divide-y rounded-xl border bg-card">
      {alerts.data.map(({ level, message, tab }) => {
        const { icon: Icon, className } = ALERT_STYLES[level];
        return (
          <li key={message} className="flex items-center gap-3 px-4 py-2 text-sm">
            <Icon className={cn("size-4 shrink-0", className)} aria-label={level} />
            <span className="min-w-0 flex-1">{message}</span>
            <Button size="sm" variant="ghost" onClick={() => goTo(tab)}>
              Review
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function Overview() {
  const { range, goTo } = useAdminParams();
  const summary = trpc.admin.overview.summary.useQuery({ range });
  const series = trpc.admin.analytics.series.useQuery({ range });
  const breakdown = trpc.admin.analytics.breakdown.useQuery({ range });
  const audit = trpc.admin.system.audit.useQuery({ page: 1, search: "" });
  const sync = useDiscordSync();
  const period = RANGE_LABELS[range].toLowerCase();

  return (
    <div className="space-y-4">
      <Alerts />
      <QueryView query={summary} rows={5}>
        {({ traffic, xp }) => (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label={`Unique visitors, ${period}`} value={traffic.visitors.value} delta={traffic.visitors.delta} hint={`${traffic.viewsPerVisitor} views each`} />
            <StatTile label={`Page views, ${period}`} value={traffic.pageViews.value} delta={traffic.pageViews.delta} />
            <StatTile label="Online now" value={traffic.online.users + traffic.online.guests} hint={`${traffic.online.users} signed in, last 5 min`} />
            <StatTile label={`New sign-ups, ${period}`} value={traffic.signups.value} delta={traffic.signups.delta} />
            <StatTile label="Registered users" value={traffic.usersTotal} />
            <StatTile label="Active this week" value={traffic.active.wau} hint={`${traffic.active.dau} today, ${traffic.active.mau} this month`} />
            <StatTile label="Total XP of registered users" value={xp.total} hint={`${xp.syncedUsers} of ${traffic.usersTotal} users have XP`} source="zone01" />
            <StatTile label="Content records" value={summary.data?.distribution.reduce((sum, row) => sum + row.count, 0) ?? 0} />
          </div>
        )}
      </QueryView>

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Traffic and growth" description="Morocco time" className="xl:col-span-2" actions={<ExportMenu dataset="traffic" range={range} />}>
          <QueryView query={series} rows={7}>{(data) => <TrafficChart series={data} />}</QueryView>
        </Panel>
        <Panel title="Quick actions">
          <div className="grid gap-2">
            <Button variant="outline" className="justify-start" disabled={sync.isPending} onClick={() => sync.mutate()}>
              <RefreshCw className={cn(sync.isPending && "animate-spin")} /> Sync Discord now
            </Button>
            <Button variant="outline" className="justify-start" onClick={() => goTo("controls")}>
              <Wrench /> Banner and maintenance
            </Button>
            <Button variant="outline" className="justify-start" onClick={() => goTo("content")}>
              <MessageSquare /> Moderate content
            </Button>
            <Button variant="outline" className="justify-start" onClick={() => goTo("users")}>
              <Download /> Find or export users
            </Button>
          </div>
          <h3 className="mb-2 mt-6 flex items-center justify-between text-sm font-semibold">
            Top registered students <SourceBadge source="zone01" />
          </h3>
          <QueryView query={summary} isEmpty={(data) => data.topStudents.length === 0} empty="No XP synced yet.">
            {({ topStudents }) => (
              <ol className="divide-y text-sm">
                {topStudents.map((student) => (
                  <li key={student.id}>
                    <button type="button" className="flex w-full justify-between py-2 text-left hover:text-primary" onClick={() => goTo("users", { open: String(student.id) })}>
                      <span className="truncate">{student.login}</span>
                      <span className="tabular-nums text-muted-foreground">{formatNumber(student.totalXp ?? 0)} XP</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </QueryView>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Content distribution" description="All records, every module" actions={<SourceBadge source="db" />}>
          <QueryView query={summary} isEmpty={(data) => data.distribution.every((row) => row.count === 0)} empty="No content has been created yet." rows={8}>
            {({ distribution }) => (
              <RankedBars
                rows={distribution.map((row) => ({ key: row.key, label: row.label, value: row.count }))}
                onSelect={(module) => goTo("content", { module })}
              />
            )}
          </QueryView>
        </Panel>
        <Panel title="Top modules" description={`Page views, ${period}`} actions={<SourceBadge source="db" />}>
          <QueryView query={breakdown} isEmpty={(data) => data.modules.length === 0} empty="No visits recorded in this period." rows={8}>
            {({ modules }) => (
              <RankedBars rows={modules.map((row) => ({ key: row.name, label: humanize(row.name), value: row.views, detail: `${row.visitors} visitors` }))} />
            )}
          </QueryView>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ActivityFeed limit={12} />
        <Panel
          title="Latest admin actions"
          actions={
            <Button size="sm" variant="ghost" onClick={() => goTo("audit")}>
              <ScrollText /> Full log
            </Button>
          }
        >
          <QueryView query={audit} isEmpty={(data) => data.rows.length === 0} empty="No admin actions yet.">
            {({ rows }) => (
              <ul className="divide-y text-sm">
                {rows.slice(0, 10).map((row) => (
                  <li key={row.id} className="flex justify-between gap-3 py-2">
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{row.action}</span>{" "}
                      <span className="text-muted-foreground">
                        {row.targetType}
                        {row.targetId && ` #${row.targetId}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatAgo(row.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </QueryView>
        </Panel>
      </div>
    </div>
  );
}
