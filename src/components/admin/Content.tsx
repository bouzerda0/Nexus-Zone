import { useCallback, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Archive, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import { formatAgo, formatDate, humanize, type AdminOutputs } from "./format";
import { ConfirmDialog, ExportMenu, FilterSelect, ImpactList, LinkedRecords, Pager, Panel, Pill, QueryView, RecordFields, SearchInput } from "./ui";
import { useAdminParams } from "./useAdminParams";

type ModuleInfo = AdminOutputs["content"]["modules"][number];
type Action = { type: "archive" | "delete"; ids: string[] };

const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Title A to Z" },
] as const;

const plural = (count: number) => `${count} ${count === 1 ? "record" : "records"}`;

function ActionDialog({ module, action, onClose, onDone }: { module: ModuleInfo; action: Action; onClose: () => void; onDone: () => void }) {
  const utils = trpc.useUtils();
  const isDelete = action.type === "delete";
  const impact = trpc.admin.content.impact.useQuery({ module: module.key, ids: action.ids }, { enabled: isDelete, staleTime: 0 });
  const options = {
    onSuccess: () => {
      toast.success(`${plural(action.ids.length)} ${isDelete ? "deleted" : "archived"}`);
      onDone();
      return Promise.all([utils.admin.content.invalidate(), utils.admin.overview.invalidate(), utils.admin.system.audit.invalidate()]);
    },
    onError: (error: { message: string }) => void toast.error(error.message),
  };
  const remove = trpc.admin.content.delete.useMutation(options);
  const archive = trpc.admin.content.archive.useMutation(options);
  const input = { module: module.key, ids: action.ids };

  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={`${isDelete ? "Delete" : "Archive"} ${plural(action.ids.length)} from ${module.label}?`}
      description={isDelete ? "These rows are permanently deleted and cannot be restored." : "They are marked as closed and no longer offered to students. Nothing is deleted."}
      confirmLabel={isDelete ? "Delete permanently" : "Archive"}
      destructive={isDelete}
      pending={remove.isPending || archive.isPending}
      disabled={isDelete && !impact.data}
      onConfirm={() => (isDelete ? remove : archive).mutate(input)}
    >
      {isDelete && <QueryView query={impact} rows={2}>{(rows) => <ImpactList rows={rows} />}</QueryView>}
    </ConfirmDialog>
  );
}

function RecordDrawer({ module, id, onClose, onAction }: { module: ModuleInfo; id: string; onClose: () => void; onAction: (action: Action) => void }) {
  const detail = trpc.admin.content.detail.useQuery({ module: module.key, id });
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle>{module.label}</SheetTitle>
          <SheetDescription>Record {id}</SheetDescription>
        </SheetHeader>
        <div className="space-y-6 p-4">
          <QueryView query={detail} rows={8}>
            {({ row, linked }) => (
              <>
                <RecordFields record={row} />
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Linked records</h3>
                  <LinkedRecords groups={linked} />
                </section>
                <div className="flex gap-2">
                  {module.canArchive && (
                    <Button size="sm" variant="outline" onClick={() => onAction({ type: "archive", ids: [id] })}>
                      <Archive /> Archive
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="text-rose-600 dark:text-rose-400" onClick={() => onAction({ type: "delete", ids: [id] })}>
                    <Trash2 /> Delete
                  </Button>
                </div>
              </>
            )}
          </QueryView>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ModuleTable({ module }: { module: ModuleInfo }) {
  const { search, page, open, get, update } = useAdminParams();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [action, setAction] = useState<Action | null>(null);
  const status = module.statuses.find((value) => value === get("status"));
  const sort = SORTS.find((option) => option.value === get("sort"))?.value ?? "newest";
  const list = trpc.admin.content.list.useQuery({ module: module.key, search, page, status, sort }, { placeholderData: keepPreviousData });
  const onSearch = useCallback((q: string) => update({ q }), [update]);

  const visible = list.data?.rows.map((row) => row.id) ?? [];
  const ids = visible.filter((id) => selected.has(id));
  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Panel title={module.label} description={plural(module.count)} actions={<ExportMenu dataset={module.key} />}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={onSearch} placeholder={`Search ${module.label.toLowerCase()}`} />
        {module.statuses.length > 0 && (
          <FilterSelect
            label="Status"
            allLabel="All statuses"
            value={status}
            options={module.statuses.map((value) => ({ value, label: humanize(value.toLowerCase()) }))}
            onChange={(value) => update({ status: value })}
          />
        )}
        <FilterSelect label="Sort by" value={sort} options={SORTS} onChange={(value) => update({ sort: value })} />
        {ids.length > 0 && (
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-sm tabular-nums">{ids.length} selected</span>
            {module.canArchive && (
              <Button size="sm" variant="outline" onClick={() => setAction({ type: "archive", ids })}>
                <Archive /> Archive
              </Button>
            )}
            <Button size="sm" variant="outline" className="text-rose-600 dark:text-rose-400" onClick={() => setAction({ type: "delete", ids })}>
              <Trash2 /> Delete
            </Button>
          </div>
        )}
      </div>
      <QueryView query={list} isEmpty={(data) => data.total === 0} empty={search || status ? "No records match these filters." : "No records in this module yet."} rows={8}>
        {({ rows, total, pageSize }) => (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox
                      aria-label="Select all on this page"
                      checked={ids.length === visible.length ? true : ids.length > 0 ? "indeterminate" : false}
                      onCheckedChange={(checked) => setSelected(new Set(checked === true ? visible : []))}
                    />
                  </TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead>Details</TableHead>
                  <TableHead>Owner</TableHead>
                  {module.statuses.length > 0 && <TableHead>Status</TableHead>}
                  <TableHead>Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-state={selected.has(row.id) ? "selected" : undefined}>
                    <TableCell>
                      <Checkbox aria-label={`Select ${row.title}`} checked={selected.has(row.id)} onCheckedChange={(checked) => toggle(row.id, checked === true)} />
                    </TableCell>
                    <TableCell className="max-w-64">
                      <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" onClick={() => update({ open: row.id })}>
                        {row.title || "Untitled"}
                      </button>
                    </TableCell>
                    <TableCell className="max-w-72 truncate text-muted-foreground">{row.summary}</TableCell>
                    <TableCell>{row.owner ?? <span className="text-muted-foreground">None</span>}</TableCell>
                    {module.statuses.length > 0 && <TableCell>{row.status && <Pill>{humanize(row.status.toLowerCase())}</Pill>}</TableCell>}
                    <TableCell className="tabular-nums" title={formatDate(row.createdAt)}>{formatAgo(row.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager page={page} pageSize={pageSize} total={total} onPage={(next) => update({ page: next })} />
          </>
        )}
      </QueryView>
      {open && <RecordDrawer module={module} id={open} onClose={() => update({ open: null })} onAction={setAction} />}
      {action && (
        <ActionDialog
          module={module}
          action={action}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            setSelected(new Set());
            if (action.type === "delete") update({ open: null });
          }}
        />
      )}
    </Panel>
  );
}

export function Content() {
  const { get, goTo } = useAdminParams();
  const modules = trpc.admin.content.modules.useQuery();
  return (
    <QueryView query={modules} rows={10}>
      {(items) => {
        const active = items.find((item) => item.key === get("module")) ?? items[0];
        if (!active) return null;
        return (
          <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="lg:hidden">
              <FilterSelect
                label="Module"
                value={active.key}
                options={items.map((item) => ({ value: item.key, label: `${item.label} (${item.count})` }))}
                onChange={(module) => module && goTo("content", { module })}
              />
            </div>
            <nav aria-label="Modules" className="hidden space-y-4 lg:block">
              {[...new Set(items.map((item) => item.group))].map((group) => (
                <div key={group}>
                  <p className="mb-1 px-2 text-xs text-muted-foreground">{group}</p>
                  {items
                    .filter((item) => item.group === group)
                    .map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        aria-current={item === active ? "page" : undefined}
                        onClick={() => goTo("content", { module: item.key })}
                        className={cn("flex w-full justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted", item === active && "bg-muted font-medium")}
                      >
                        {item.label}
                        <span className="tabular-nums text-muted-foreground">{item.count}</span>
                      </button>
                    ))}
                </div>
              ))}
            </nav>
            <ModuleTable key={active.key} module={active} />
          </div>
        );
      }}
    </QueryView>
  );
}
