import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/providers/trpc";
import { formatAgo } from "./format";
import { Panel, Pill, QueryView } from "./ui";

export function ActivityFeed({ limit }: { limit?: number }) {
  const [live, setLive] = useState(false);
  const activity = trpc.admin.analytics.activity.useQuery(undefined, {
    refetchInterval: live ? 15_000 : false,
  });
  return (
    <Panel
      title="Recent activity"
      description="Visits, sign-ins and new content"
      actions={
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Live
          <Switch checked={live} onCheckedChange={setLive} />
        </label>
      }
    >
      <QueryView query={activity} isEmpty={(items) => items.length === 0} empty="No activity recorded yet.">
        {(items) => (
          <ul className="max-h-96 divide-y overflow-y-auto">
            {items.slice(0, limit).map((item, index) => (
              <li key={`${item.at}-${index}`} className="flex items-center gap-3 py-2 text-sm">
                <Pill>{item.kind}</Pill>
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{item.actor ?? "Guest"}</span>{" "}
                  <span className="text-muted-foreground">{item.label}</span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground" title={item.device ?? undefined}>
                  {formatAgo(item.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Panel>
  );
}
