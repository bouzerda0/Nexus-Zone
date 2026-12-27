import { useState } from "react";
import { Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/providers/trpc";

export function AdminLogin({ notice, onSuccess }: { notice?: string; onSuccess: () => void }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const login = trpc.admin.login.useMutation({
    onSuccess: ({ token }) => {
      if (token) localStorage.setItem("jwt", token);
      onSuccess();
    },
  });
  const message = login.error?.message ?? notice;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <form
        className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate({ identifier: identifier.trim(), password });
        }}
      >
        <div className="space-y-1">
          <Shield className="size-6 text-primary" aria-hidden />
          <h1 className="text-lg font-semibold">Admin sign in</h1>
          <p className="text-sm text-muted-foreground">Use your Zone01 login. Access is limited to approved administrators.</p>
        </div>
        <label className="block space-y-1.5 text-sm">
          <span>Login or email</span>
          <Input required autoFocus autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm">
          <span>Password</span>
          <Input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        {message && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{message}</p>}
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {login.isPending ? "Signing in..." : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
