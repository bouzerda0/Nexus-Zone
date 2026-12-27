import { trpc } from "@/providers/trpc";
import { ActivityFeed } from "./ActivityFeed";
import { RankedBars, TrafficChart, UsageHeatmap } from "./charts";
import { humanize, RANGE_LABELS, type AdminOutputs } from "./format";
import { ExportMenu, Panel, QueryView, StatTile } from "./ui";
import { useAdminParams } from "./useAdminParams";

type Breakdown = AdminOutputs["analytics"]["breakdown"];

const BREAKDOWNS: ReadonlyArray<{ key: keyof Breakdown; title: string }> = [
  { key: "modules", title: "Top modules" },
  { key: "pages", title: "Top pages" },
  { key: "referrers", title: "Top referrers" },
  { key: "devices", title: "Devices" },
  { key: "browsers", title: "Browsers" },
  { key: "systems", title: "Operating systems" },
];

export function Traffic() {
  const { range } = useAdminParams();
  const summary = trpc.admin.analytics.summary.useQuery({ range });
  const series = trpc.admin.analytics.series.useQuery({ range });
  const breakdown = trpc.admin.analytics.breakdown.useQuery({ range });
  const heatmap = trpc.admin.analytics.heatmap.useQuery({ range });
  const period = RANGE_LABELS[range].toLowerCase();

  return (
    <div className="space-y-4">
      <QueryView query={summary} rows={5}>
        {(data) => (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Unique visitors today" value={data.uniqueVisitors.today.value} delta={data.uniqueVisitors.today.delta} />
            <StatTile label="Unique visitors, 7 days" value={data.uniqueVisitors.week.value} delta={data.uniqueVisitors.week.delta} />
            <StatTile label="Unique visitors, 30 days" value={data.uniqueVisitors.month.value} delta={data.uniqueVisitors.month.delta} />
            <StatTile label="Unique visitors, all time" value={data.uniqueVisitors.allTime.value} />
            <StatTile label={`Page views, ${period}`} value={data.pageViews.value} delta={data.pageViews.delta} hint={`${data.viewsPerVisitor} per visitor`} />
            <StatTile label="Signed-in users: day / week / month" value={`${data.active.dau} / ${data.active.wau} / ${data.active.mau}`} />
            <StatTile label="Online now" value={data.online.users + data.online.guests} hint={`${data.online.users} signed in, ${data.online.guests} guests`} />
            <StatTile
              label={`New / returning users, ${period}`}
              value={data.newVisitors === null ? "Pick a range" : `${data.newVisitors} / ${data.returningVisitors}`}
              hint="Signed-in users who visited"
            />
          </div>
        )}
      </QueryView>
      <p className="text-xs text-muted-foreground">
        Guests are counted once per day: their anonymous ID changes daily, so someone who never signs in counts again each day.
      </p>
      <Panel title="Traffic and growth" description="Morocco time" actions={<ExportMenu dataset="traffic" range={range} />}>
        <QueryView query={series} rows={7}>{(data) => <TrafficChart series={data} />}</QueryView>
      </Panel>
      <Panel title="Peak usage" description="Page views by weekday and hour, Morocco time">
        <QueryView query={heatmap} isEmpty={(cells) => cells.length === 0} empty="No visits recorded in this period." rows={6}>
          {(cells) => <UsageHeatmap cells={cells} />}
        </QueryView>
      </Panel>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {BREAKDOWNS.map(({ key, title }) => (
          <Panel key={key} title={title}>
            <QueryView query={breakdown} isEmpty={(data) => data[key].length === 0} empty="No data in this period.">
              {(data) => (
                <RankedBars
                  rows={data[key].map((row) => ({
                    key: row.name,
                    label: key === "modules" ? humanize(row.name) : row.name,
                    value: row.views,
                    detail: `${row.visitors} visitors`,
                  }))}
                />
              )}
            </QueryView>
          </Panel>
        ))}
      </div>
      <ActivityFeed />
    </div>
  );
}
