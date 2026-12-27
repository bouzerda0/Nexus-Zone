import { useEffect, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Database, Download, GraduationCap, Inbox, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { trpc } from "@/providers/trpc";
import { formatNumber, formatValue, humanize, type Range } from "./format";

export function Panel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card", className)}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

interface QueryLike<T> {
  data: T | undefined;
  error: { message: string } | null;
  isPending: boolean;
  refetch: () => unknown;
}

/** Loading, error and empty states shared by every section. */
export function QueryView<T>({
  query,
  children,
  isEmpty,
  empty = "Nothing here yet.",
  rows = 4,
}: {
  query: QueryLike<T>;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: string;
  rows?: number;
}) {
  if (query.data === undefined && query.isPending) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (query.data === undefined) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
        <TriangleAlert className="size-5 text-amber-500" aria-hidden />
        <p className="max-w-md text-sm text-muted-foreground">{query.error?.message ?? "Could not load this section."}</p>
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          <RefreshCw /> Retry
        </Button>
      </div>
    );
  }
  if (isEmpty?.(query.data)) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
        <Inbox className="size-5" aria-hidden />
        <p className="text-sm">{empty}</p>
      </div>
    );
  }
  return children(query.data);
}

export function SourceBadge({ source }: { source: "db" | "zone01" }) {
  const Icon = source === "db" ? Database : GraduationCap;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground">
      <Icon className="size-3" aria-hidden />
      {source === "db" ? "Nexus DB" : "Synced from Zone01"}
    </span>
  );
}

function Delta({ value }: { value: number }) {
  const Icon = value < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <span
      className={cn(
        "inline-flex items-center text-xs font-medium tabular-nums",
        value > 0 && "text-emerald-600 dark:text-emerald-400",
        value < 0 && "text-rose-600 dark:text-rose-400",
        value === 0 && "text-muted-foreground"
      )}
    >
      {value !== 0 && <Icon className="size-3.5" aria-hidden />}
      {value > 0 ? "+" : ""}
      {formatNumber(value)}%
    </span>
  );
}

export function StatTile({
  label,
  value,
  delta,
  hint,
  source = "db",
}: {
  label: string;
  value: number | string;
  delta?: number | null;
  hint?: string;
  source?: "db" | "zone01";
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold tabular-nums">
          {typeof value === "number" ? formatNumber(value) : value}
        </span>
        {typeof delta === "number" && <Delta value={delta} />}
      </div>
      {hint && <p className="mb-2 mt-1 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-auto pt-1">
        <SourceBadge source={source} />
      </div>
    </div>
  );
}

const PILL_TONES = {
  good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  bad: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  neutral: "border-border bg-muted text-muted-foreground",
} as const;

export function Pill({ tone = "neutral", children }: { tone?: keyof typeof PILL_TONES; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs", PILL_TONES[tone])}>
      {children}
    </span>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  const [text, setText] = useState(value);
  const [committed, setCommitted] = useState(value);
  if (committed !== value) {
    setCommitted(value);
    setText(value);
  }

  useEffect(() => {
    if (text === value) return;
    const timer = window.setTimeout(() => onChange(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text, value, onChange]);

  return (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        maxLength={100}
        onChange={(event) => setText(event.target.value)}
        className="pl-8"
      />
    </div>
  );
}

const ALL = "__all";

export function FilterSelect({
  label,
  value,
  options,
  onChange,
  allLabel,
}: {
  label: string;
  value: string | undefined;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string | null) => void;
  allLabel?: string;
}) {
  return (
    <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? null : next)}>
      <SelectTrigger size="sm" aria-label={label} className="min-w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Pagination" className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {total.toLocaleString("en")} {total === 1 ? "record" : "records"}
      </span>
      <div className="flex items-center gap-2">
        <Button size="icon-sm" variant="outline" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <span className="tabular-nums">
          Page {page} of {pages}
        </span>
        <Button size="icon-sm" variant="outline" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}

export function RecordFields({ record }: { record: Record<string, unknown> }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
      {Object.entries(record).map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted-foreground">{humanize(key)}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words tabular-nums">{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Collapsible groups of dependent records, skipping empty ones. */
export function LinkedRecords({
  groups,
}: {
  groups: ReadonlyArray<{ label: string; count: number; rows: Record<string, unknown>[] | null }>;
}) {
  const filled = groups.filter((group) => group.count > 0);
  if (filled.length === 0) return <p className="text-sm text-muted-foreground">No linked records.</p>;
  return (
    <div className="divide-y rounded-lg border">
      {filled.map(({ label, count, rows }) => (
        <details key={label} className="group">
          <summary className="flex cursor-pointer items-center justify-between px-3 py-2 text-sm hover:bg-muted/50">
            {label}
            <span className="tabular-nums text-muted-foreground">{count}</span>
          </summary>
          <div className="space-y-3 border-t bg-background/50 p-3">
            {rows?.map((row, index) => <RecordFields key={index} record={row} />)}
            {rows && count > rows.length && (
              <p className="text-xs text-muted-foreground">
                Showing {rows.length} of {count}.
              </p>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

/** Confirmation with the exact consequences and optional typed text. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmText,
  destructive = true,
  pending,
  disabled,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmText?: string;
  destructive?: boolean;
  pending: boolean;
  disabled?: boolean;
  onConfirm: (typed: string) => void;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setTyped("");
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {confirmText && (
          <label className="space-y-1.5 text-sm">
            <span>
              Type <strong>{confirmText}</strong> to confirm
            </span>
            <Input value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            className={cn(destructive && "bg-rose-600 text-white hover:bg-rose-700")}
            disabled={pending || disabled || (confirmText !== undefined && typed !== confirmText)}
            onClick={() => onConfirm(typed)}
          >
            {pending ? "Working..." : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ImpactList({ rows }: { rows: ReadonlyArray<{ label: string; count: number }> }) {
  return (
    <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border text-sm">
      {rows
        .filter((row) => row.count > 0)
        .map((row) => (
          <li key={row.label} className="flex justify-between px-3 py-1.5">
            <span>{row.label}</span>
            <span className="tabular-nums">{row.count}</span>
          </li>
        ))}
    </ul>
  );
}

export function ExportMenu({ dataset, range }: { dataset: string; range?: Range }) {
  const exportData = trpc.admin.operations.export.useMutation({
    onSuccess: ({ filename, body, rows, truncated }) => {
      const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows} rows${truncated ? " (row limit reached)" : ""}`);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" disabled={exportData.isPending}>
          <Download /> Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(["csv", "json"] as const).map((format) => (
          <DropdownMenuItem key={format} onSelect={() => exportData.mutate({ dataset, format, range })}>
            All rows as {format.toUpperCase()}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
