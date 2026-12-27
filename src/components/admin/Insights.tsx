import { trpc } from "@/providers/trpc";
import { RankedBars } from "./charts";
import { formatAgo, humanize, RANGE_LABELS } from "./format";
import { Panel, QueryView, StatTile } from "./ui";
import { useAdminParams } from "./useAdminParams";

export function Insights() {
  const { range, goTo } = useAdminParams();
  const engagement = trpc.admin.analytics.engagement.useQuery({ range });
  const period = RANGE_LABELS[range].toLowerCase();

  return (
    <QueryView query={engagement} rows={8}>
      {({ retention, usage, powerUsers, unanswered }) => (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["Came back the next day", retention.d1],
                ["Came back within 7 days", retention.d7],
              ] as const
            ).map(([label, { rate, users }]) => (
              <StatTile
                key={label}
                label={label}
                value={rate === null ? "Not enough data" : `${rate}%`}
                hint={`Of ${users} signed-in users, last 90 days`}
              />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Most used features" description={`Items created or joined, ${period}`}>
              <QueryView query={engagement} isEmpty={() => usage.length === 0} empty="Nothing was created in this period.">
                {() => (
                  <RankedBars
                    rows={usage.map((row) => ({ key: row.kind, label: humanize(row.kind), value: row.actions, detail: `${row.people} people` }))}
                  />
                )}
              </QueryView>
            </Panel>
            <Panel title="Most active users" description={`Content first, then page views, ${period}`}>
              <QueryView query={engagement} isEmpty={() => powerUsers.length === 0} empty="No active users in this period.">
                {() => (
                  <ol className="divide-y text-sm">
                    {powerUsers.map((user) => (
                      <li key={user.id}>
                        <button type="button" onClick={() => goTo("users", { open: String(user.id) })} className="flex w-full justify-between gap-3 py-2 text-left hover:text-primary">
                          <span className="truncate">{user.login}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {user.actions} actions, {user.views} views
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </QueryView>
            </Panel>
          </div>
          <Panel title="Posts nobody responded to" description={`Older than 2 days, created in ${period}`}>
            <QueryView query={engagement} isEmpty={() => unanswered.length === 0} empty="No unanswered posts in this period.">
              {() => (
                <ul className="divide-y text-sm">
                  {unanswered.map((item) => (
                    <li key={`${item.module}-${item.id}`}>
                      <button type="button" onClick={() => goTo("content", { module: item.module, open: String(item.id) })} className="flex w-full justify-between gap-3 py-2 text-left hover:text-primary">
                        <span className="min-w-0 truncate">{item.title}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {humanize(item.module.replace("-", " "))}, {formatAgo(item.at)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </QueryView>
          </Panel>
        </div>
      )}
    </QueryView>
  );
}
