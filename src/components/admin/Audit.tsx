import { useCallback } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { trpc } from "@/providers/trpc";
import { formatDate, formatValue, humanize } from "./format";
import { ExportMenu, FilterSelect, Pager, Panel, QueryView, SearchInput } from "./ui";
import { useAdminParams } from "./useAdminParams";

export function Audit() {
  const { search, page, get, update } = useAdminParams();
  const action = get("action");
  const log = trpc.admin.system.audit.useQuery({ search, page, action }, { placeholderData: keepPreviousData });
  const onSearch = useCallback((q: string) => update({ q }), [update]);

  return (
    <Panel title="Audit log" description="Every admin change. The database rejects edits and deletions." actions={<ExportMenu dataset="audit" />}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={onSearch} placeholder="Search admin, target or details" />
        <FilterSelect
          label="Action"
          allLabel="All actions"
          value={action}
          options={(log.data?.actions ?? []).map((value) => ({ value, label: value }))}
          onChange={(value) => update({ action: value })}
        />
      </div>
      <QueryView query={log} isEmpty={(data) => data.total === 0} empty="No matching actions." rows={8}>
        {({ rows, total, pageSize }) => (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {["When", "Admin", "Action", "Target", "Details"].map((heading) => (
                    <TableHead key={heading}>{heading}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="tabular-nums">{formatDate(row.createdAt)}</TableCell>
                    <TableCell>{row.actorEmail}</TableCell>
                    <TableCell className="font-medium">{row.action}</TableCell>
                    <TableCell>
                      {row.targetType}
                      {row.targetId && <span className="text-muted-foreground"> {row.targetId}</span>}
                    </TableCell>
                    <TableCell className="min-w-64 whitespace-normal break-words text-muted-foreground">
                      {Object.entries(row.metadata).map(([key, value]) => `${humanize(key)}: ${formatValue(value)}`).join(", ") || "None"}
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
  );
}
