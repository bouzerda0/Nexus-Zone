import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { AdminShell } from "@/components/admin/AdminShell";
import { trpc } from "@/providers/trpc";

/** The server decides who is an admin; this page only reflects its answer. */
export default function Admin() {
  const queryClient = useQueryClient();
  const session = trpc.admin.session.useQuery(undefined, {
    retry: false,
    staleTime: 0,
    refetchInterval: (query) => (query.state.data ? 60_000 : false),
    refetchOnWindowFocus: true,
  });
  const logout = trpc.admin.logout.useMutation({
    onSettled: () => {
      localStorage.removeItem("jwt");
      queryClient.clear();
      window.location.assign("/admin");
    },
  });
  const code = session.error?.data?.code;

  if (code === "UNAUTHORIZED" || code === "FORBIDDEN") {
    return (
      <AdminLogin
        notice={code === "FORBIDDEN" ? "This account is not an administrator." : undefined}
        onSuccess={() => {
          queryClient.clear();
          void session.refetch();
        }}
      />
    );
  }
  if (session.data) return <AdminShell session={session.data} onLogout={() => logout.mutate()} />;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-sm text-muted-foreground">
      {session.error ? (
        <>
          <p role="alert">Could not reach the server.</p>
          <Button variant="outline" onClick={() => void session.refetch()}>
            Retry
          </Button>
        </>
      ) : (
        <Spinner className="size-6" />
      )}
    </main>
  );
}
