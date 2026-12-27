import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import type { AdminOutputs } from "./format";
import { ConfirmDialog, Panel, Pill, QueryView, RecordFields } from "./ui";
import { useAdminParams } from "./useAdminParams";

type Check = AdminOutputs["operations"]["hygiene"][number];

function FixDialog({ check, onClose }: { check: Check; onClose: () => void }) {
  const utils = trpc.useUtils();
  const preview = trpc.admin.operations.hygienePreview.useQuery({ key: check.key }, { staleTime: 0 });
  const fix = trpc.admin.operations.hygieneFix.useMutation({
    onSuccess: ({ changed }) => {
      toast.success(`${changed} ${changed === 1 ? "record" : "records"} ${check.fix === "delete" ? "deleted" : "updated"}`);
      onClose();
      return utils.admin.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const count = preview.data?.count ?? check.count;
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={`${check.fix === "delete" ? "Delete" : "Update"} ${count} ${count === 1 ? "record" : "records"}?`}
      description={`${check.label}. ${check.description}`}
      confirmLabel={check.fix === "delete" ? "Delete permanently" : "Update records"}
      destructive={check.fix === "delete"}
      pending={fix.isPending}
      disabled={!preview.data?.count}
      onConfirm={() => fix.mutate({ key: check.key })}
    >
      <QueryView query={preview} rows={3}>
        {({ rows }) => (
          <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border p-3">
            {rows.map((row, index) => <RecordFields key={index} record={row} />)}
            {count > rows.length && <p className="text-xs text-muted-foreground">Showing {rows.length} of {count}.</p>}
          </div>
        )}
      </QueryView>
    </ConfirmDialog>
  );
}

export function Hygiene() {
  const { goTo } = useAdminParams();
  const [selected, setSelected] = useState<Check | null>(null);
  const checks = trpc.admin.operations.hygiene.useQuery();
  return (
    <Panel
      title="Data cleanup"
      description="Finds stale and orphaned records. Nothing changes until you confirm."
      actions={
        <Button size="sm" variant="outline" disabled={checks.isFetching} onClick={() => void checks.refetch()}>
          <RefreshCw className={cn(checks.isFetching && "animate-spin")} /> Scan again
        </Button>
      }
    >
      <QueryView query={checks} rows={8}>
        {(items) => (
          <ul className="divide-y">
            {[...items].sort((a, b) => b.count - a.count).map((check) => (
              <li key={check.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-medium">{check.label}</p>
                  <p className="text-xs text-muted-foreground">{check.description}</p>
                </div>
                {check.count === 0 ? <Pill tone="good">Clean</Pill> : <Pill tone="warning">{check.count} found</Pill>}
                {check.count > 0 && (
                  <Button size="sm" variant="outline" onClick={() => (check.module ? goTo("content", { module: check.module, sort: "oldest" }) : setSelected(check))}>
                    {check.module ? "Review records" : "Preview and fix"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      {selected && <FixDialog check={selected} onClose={() => setSelected(null)} />}
    </Panel>
  );
}
