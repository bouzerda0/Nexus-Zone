import { useCallback, useEffect, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Eye, EyeOff, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import { formatAgo, formatDate, type AdminOutputs } from "./format";
import { FilterSelect, Pager, Panel, Pill, QueryView, SearchInput } from "./ui";
import { useAdminParams } from "./useAdminParams";
import { useDiscordSync } from "./useDiscordSync";

const STATUSES = [
  { value: "visible", label: "Visible" },
  { value: "hidden", label: "Hidden" },
] as const;

type Run = AdminOutputs["announcements"]["runs"][number];

function useCountdown(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  const active = until > now;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return Math.max(0, Math.ceil((until - now) / 1_000));
}

const RunPill = ({ run }: { run: Run }) =>
  run.ok ? <Pill tone="good">Succeeded</Pill> : <Pill tone={run.retryAfterMs ? "warning" : "bad"}>{run.retryAfterMs ? "Rate limited" : "Failed"}</Pill>;

function SyncPanel() {
  const status = trpc.admin.announcements.status.useQuery(undefined, { refetchInterval: 30_000 });
  const runs = trpc.admin.announcements.runs.useQuery();
  const sync = useDiscordSync();
  const wait = useCountdown(status.dataUpdatedAt + (status.data?.retryAfterMs ?? 0));

  return (
    <Panel
      title="Discord sync"
      description="Automatic syncs are listed only when they changed something or failed"
      actions={
        <Button size="sm" disabled={sync.isPending || wait > 0 || !status.data?.configured} onClick={() => sync.mutate()}>
          <RefreshCw className={cn(sync.isPending && "animate-spin")} />
          {wait > 0 ? `Retry in ${wait}s` : sync.isPending ? "Syncing..." : "Sync now"}
        </Button>
      }
    >
      <QueryView query={status} rows={1}>
        {({ configured, lastSyncedAt }) => (
          <p className="mb-4 text-sm">
            {configured ? `Last synced ${formatAgo(lastSyncedAt)}.` : "Set DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID to enable syncing."}
          </p>
        )}
      </QueryView>
      <QueryView query={runs} isEmpty={(rows) => rows.length === 0} empty="No syncs recorded yet.">
        {(rows) => (
          <div className="max-h-72 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {["When", "Started by", "Result", "Duration", "Fetched", "New", "Edited", "Gone from Discord"].map((heading) => (
                    <TableHead key={heading}>{heading}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((run) => (
                  <TableRow key={run.id} className="tabular-nums">
                    <TableCell title={formatDate(run.createdAt)}>{formatAgo(run.createdAt)}</TableCell>
                    <TableCell>{run.trigger === "admin" ? "Admin" : "Automatic"}</TableCell>
                    <TableCell>
                      <RunPill run={run} />
                      {run.message && <p className="mt-1 max-w-xs whitespace-normal text-xs text-muted-foreground">{run.message}</p>}
                    </TableCell>
                    <TableCell>{run.durationMs} ms</TableCell>
                    <TableCell>{run.fetched}</TableCell>
                    <TableCell>{run.inserted}</TableCell>
                    <TableCell>{run.updated}</TableCell>
                    <TableCell>{run.removed}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

export function Announcements() {
  const { search, page, get, update } = useAdminParams();
  const status = STATUSES.find((option) => option.value === get("status"))?.value;
  const utils = trpc.useUtils();
  const list = trpc.admin.announcements.list.useQuery({ search, page, status }, { placeholderData: keepPreviousData });
  const setHidden = trpc.admin.announcements.setHidden.useMutation({
    onSuccess: (_, { hidden }) => {
      toast.success(hidden ? "Hidden from students" : "Visible to students");
      return utils.admin.announcements.list.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const onSearch = useCallback((q: string) => update({ q }), [update]);

  return (
    <div className="space-y-4">
      <SyncPanel />
      <Panel title="Announcements" description="Hidden announcements stay hidden after the next sync">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={onSearch} placeholder="Search text, author or ID" />
          <FilterSelect label="Status" allLabel="All statuses" value={status} options={STATUSES} onChange={(value) => update({ status: value })} />
        </div>
        <QueryView query={list} isEmpty={(data) => data.total === 0} empty="No announcements found." rows={6}>
          {({ rows, total, pageSize }) => (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    {["Message", "Message ID", "Published", "First synced", "Status", "Action"].map((heading) => (
                      <TableHead key={heading}>{heading}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="min-w-64 max-w-md whitespace-normal">
                        <p className="line-clamp-2">{row.preview}</p>
                        <p className="text-xs text-muted-foreground">{row.authorName}</p>
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{row.discordMessageId}</TableCell>
                      <TableCell className="tabular-nums">{formatDate(row.publishedAt)}</TableCell>
                      <TableCell className="tabular-nums">{formatDate(row.syncedAt)}</TableCell>
                      <TableCell>{row.hidden ? <Pill>Hidden</Pill> : <Pill tone="good">Visible</Pill>}</TableCell>
                      <TableCell>
                        <Button size="sm" variant="outline" disabled={setHidden.isPending} onClick={() => setHidden.mutate({ discordMessageId: row.discordMessageId, hidden: !row.hidden })}>
                          {row.hidden ? <Eye /> : <EyeOff />}
                          {row.hidden ? "Show" : "Hide"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Pager page={page} pageSize={pageSize} total={total} onPage={(next) => update({ page: next })} />
            </>
          )}
        </QueryView>
      </Panel>
    </div>
  );
}
