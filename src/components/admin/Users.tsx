import { useCallback, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { trpc } from "@/providers/trpc";
import { formatAgo, formatDate, formatNumber, humanize } from "./format";
import { ConfirmDialog, ExportMenu, FilterSelect, ImpactList, LinkedRecords, Pager, Panel, Pill, QueryView, RecordFields, SearchInput } from "./ui";
import { useAdminParams } from "./useAdminParams";

const ROLES = [
  { value: "user", label: "User" },
  { value: "admin", label: "Admin" },
] as const;
const STATUSES = [
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
] as const;
const SORTS = [
  { value: "joined", label: "Newest first" },
  { value: "lastSeen", label: "Last seen" },
  { value: "login", label: "Login A to Z" },
  { value: "xp", label: "Most XP" },
] as const;

const pick = <T extends string>(options: ReadonlyArray<{ value: T }>, value: string | undefined) =>
  options.find((option) => option.value === value)?.value;

function UserDrawer({ userId, onClose }: { userId: number; onClose: () => void }) {
  const [dialog, setDialog] = useState<"suspend" | "delete" | null>(null);
  const utils = trpc.useUtils();
  const detail = trpc.admin.users.detail.useQuery({ userId });
  const onError = (error: { message: string }) => void toast.error(error.message);
  const done = (message: string) => () => {
    toast.success(message);
    setDialog(null);
    return Promise.all([utils.admin.users.invalidate(), utils.admin.overview.invalidate(), utils.admin.system.audit.invalidate()]);
  };
  const setRole = trpc.admin.users.setRole.useMutation({ onSuccess: done("Role updated"), onError });
  const setSuspended = trpc.admin.users.setSuspended.useMutation({ onSuccess: done("Account status updated"), onError });
  const remove = trpc.admin.users.delete.useMutation({
    onSuccess: () => {
      onClose();
      return done("User deleted")();
    },
    onError,
  });

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle>{detail.data?.profile.login ?? "User"}</SheetTitle>
          <SheetDescription>{detail.data ? (detail.data.profile.email ?? "No email") : "Loading account"}</SheetDescription>
        </SheetHeader>
        <div className="p-4">
          <QueryView query={detail} rows={8}>
            {({ profile, linked, sessions, locked }) => (
              <div className="space-y-6">
                <RecordFields
                  record={{
                    Role: profile.role,
                    Status: profile.suspendedAt ? `Suspended ${formatDate(profile.suspendedAt)}` : "Active",
                    Joined: formatDate(profile.createdAt),
                    "Last seen": formatDate(profile.lastSeenAt ?? profile.lastSignInAt),
                    "Recorded sign-ins": profile.loginCount ?? 0,
                    "Zone01 ID": profile.intraId,
                    Cohort: profile.cohort,
                    Level: profile.level,
                    "XP (synced from Zone01)": formatNumber(profile.totalXp ?? 0),
                  }}
                />
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Manage account</h3>
                  {locked ? (
                    <p className="text-sm text-muted-foreground">{locked}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={setRole.isPending} onClick={() => setRole.mutate({ userId, role: profile.role === "admin" ? "user" : "admin" })}>
                          {profile.role === "admin" ? "Make regular user" : "Make admin"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={setSuspended.isPending}
                          onClick={() => (profile.suspendedAt ? setSuspended.mutate({ userId, suspended: false }) : setDialog("suspend"))}
                        >
                          {profile.suspendedAt ? "Reactivate" : "Suspend"}
                        </Button>
                        <Button size="sm" variant="outline" className="text-rose-600 dark:text-rose-400" onClick={() => setDialog("delete")}>
                          Delete account
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        The admin role lets someone manage project sources. Only ADMIN_EMAILS grants access to this dashboard.
                      </p>
                    </>
                  )}
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Linked records</h3>
                  <LinkedRecords groups={linked} />
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Recent sign-ins</h3>
                  {sessions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">None recorded yet.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border text-sm">
                      {sessions.map((session) => (
                        <li key={session.id} className="flex justify-between gap-3 px-3 py-2">
                          <span>
                            {session.browser} on {session.os} ({session.method})
                          </span>
                          <span className="text-muted-foreground">{formatDate(session.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <ConfirmDialog
                  open={dialog === "suspend"}
                  onOpenChange={() => setDialog(null)}
                  title={`Suspend ${profile.login}?`}
                  description="They will not be able to sign in or use the app until reactivated. Their content stays."
                  confirmLabel="Suspend"
                  pending={setSuspended.isPending}
                  onConfirm={() => setSuspended.mutate({ userId, suspended: true })}
                />
                <ConfirmDialog
                  open={dialog === "delete"}
                  onOpenChange={() => setDialog(null)}
                  title={`Delete ${profile.login}?`}
                  description="This permanently deletes the account and everything below, including other people's replies to their content."
                  confirmLabel="Delete permanently"
                  confirmText={profile.login}
                  pending={remove.isPending}
                  onConfirm={(confirmLogin) => remove.mutate({ userId, confirmLogin })}
                >
                  <ImpactList rows={[{ label: "User account", count: 1 }, ...linked]} />
                </ConfirmDialog>
              </div>
            )}
          </QueryView>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Users() {
  const { search, page, open, get, update } = useAdminParams();
  const role = pick(ROLES, get("role"));
  const status = pick(STATUSES, get("status"));
  const sort = pick(SORTS, get("sort")) ?? "joined";
  const list = trpc.admin.users.list.useQuery({ search, page, role, status, sort }, { placeholderData: keepPreviousData });
  const onSearch = useCallback((q: string) => update({ q }), [update]);
  const userId = Number(open);

  return (
    <Panel title="Users" description="Everyone who has signed in to Nexus-Zone" actions={<ExportMenu dataset="users" />}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={onSearch} placeholder="Search login or email" />
        <FilterSelect label="Role" allLabel="All roles" value={role} options={ROLES} onChange={(value) => update({ role: value })} />
        <FilterSelect label="Status" allLabel="All statuses" value={status} options={STATUSES} onChange={(value) => update({ status: value })} />
        <FilterSelect label="Sort by" value={sort} options={SORTS} onChange={(value) => update({ sort: value })} />
      </div>
      <QueryView query={list} isEmpty={(data) => data.total === 0} empty="No users match these filters." rows={8}>
        {({ rows, total, pageSize }) => (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {["Login", "Email", "Role", "Joined", "Last seen", "Activity", "Status"].map((heading) => (
                    <TableHead key={heading}>{heading}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((user) => (
                  <TableRow key={user.id} className="cursor-pointer" onClick={() => update({ open: user.id })}>
                    <TableCell>
                      <button type="button" className="font-medium hover:underline" onClick={() => update({ open: user.id })}>
                        {user.login}
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{user.email ?? "None"}</TableCell>
                    <TableCell>{user.role === "admin" ? <Pill>Admin</Pill> : "User"}</TableCell>
                    <TableCell className="tabular-nums" title={formatDate(user.createdAt)}>{formatAgo(user.createdAt)}</TableCell>
                    <TableCell className="tabular-nums" title={formatDate(user.lastSeenAt)}>{formatAgo(user.lastSeenAt)}</TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {user.activity.map(({ kind, count }) => `${humanize(kind)} ${count}`).join(", ") || "None"}
                    </TableCell>
                    <TableCell>{user.suspended ? <Pill tone="bad">Suspended</Pill> : <Pill tone="good">Active</Pill>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager page={page} pageSize={pageSize} total={total} onPage={(next) => update({ page: next })} />
          </>
        )}
      </QueryView>
      {Number.isInteger(userId) && userId > 0 && <UserDrawer key={userId} userId={userId} onClose={() => update({ open: null })} />}
    </Panel>
  );
}
