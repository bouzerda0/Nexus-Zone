import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import { formatDate } from "./format";
import { ConfirmDialog, Panel, Pill, QueryView, StatTile } from "./ui";

const ENV_PILLS = {
  configured: <Pill tone="good">Configured</Pill>,
  missing: <Pill>Missing</Pill>,
  expired: <Pill tone="bad">Expired</Pill>,
};

export function System() {
  const [pruning, setPruning] = useState(false);
  const utils = trpc.useUtils();
  const health = trpc.admin.system.health.useQuery(undefined, { staleTime: 0 });
  const errors = trpc.admin.system.errors.useQuery();
  const prune = trpc.admin.system.prune.useMutation({
    onSuccess: ({ deleted }) => {
      toast.success(`Archived ${deleted} old page views`);
      setPruning(false);
      return utils.admin.system.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <div className="space-y-4">
      <QueryView query={health} rows={8}>
        {({ latencyMs, databaseSize, tables, env, retentionDays }) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <StatTile label="Database response" value={`${latencyMs} ms`} hint={tables.length > 0 ? "Reachable" : "No database connected"} />
              <StatTile label="Database size" value={databaseSize ?? "Unknown"} />
              <StatTile label="Total rows" value={tables.reduce((sum, table) => sum + table.count, 0)} hint={`${tables.length} tables`} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Configuration" description="Presence only. Values are never sent to the browser.">
                <ul className="divide-y">
                  {env.map((item) => (
                    <li key={item.name} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs">{item.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.purpose}
                          {item.required ? " (required)" : ""}
                          {item.expiresAt && `, expires ${formatDate(item.expiresAt)}`}
                        </p>
                      </div>
                      {item.required && item.status === "missing" ? <Pill tone="bad">Missing</Pill> : ENV_PILLS[item.status]}
                    </li>
                  ))}
                </ul>
              </Panel>
              <Panel
                title="Tables"
                description={`Page views older than ${retentionDays} days are reduced to daily totals once a day`}
                actions={
                  <>
                    <Button size="sm" variant="outline" onClick={() => setPruning(true)}>
                      Archive old views
                    </Button>
                    <Button size="icon-sm" variant="outline" aria-label="Refresh" disabled={health.isFetching} onClick={() => void health.refetch()}>
                      <RefreshCw className={cn(health.isFetching && "animate-spin")} />
                    </Button>
                  </>
                }
              >
                <ul className="max-h-[34rem] divide-y overflow-y-auto text-sm">
                  {tables.map((table) => (
                    <li key={table.name} className="flex justify-between py-1.5">
                      <span className="font-mono text-xs">{table.name}</span>
                      <span className="tabular-nums">{table.count.toLocaleString("en")}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
            <ConfirmDialog
              open={pruning}
              onOpenChange={setPruning}
              title="Archive old page views?"
              description={`Views older than ${retentionDays} days are reduced to daily totals, then the individual rows are deleted.`}
              confirmLabel="Archive"
              destructive={false}
              pending={prune.isPending}
              onConfirm={() => prune.mutate()}
            />
          </>
        )}
      </QueryView>
      <Panel title="Backend errors" description="Latest 50, with credentials removed">
        <QueryView query={errors} isEmpty={(rows) => rows.length === 0} empty="No errors recorded.">
          {(rows) => (
            <Table>
              <TableHeader>
                <TableRow>
                  {["When", "Source", "Message"].map((heading) => (
                    <TableHead key={heading}>{heading}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="tabular-nums">{formatDate(row.createdAt)}</TableCell>
                    <TableCell className="font-mono text-xs">{row.source}</TableCell>
                    <TableCell className="min-w-64 whitespace-normal break-words">{row.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </QueryView>
      </Panel>
    </div>
  );
}
