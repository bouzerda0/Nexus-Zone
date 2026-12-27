import { useState, useEffect } from "react";

import { motion, AnimatePresence } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Fingerprint, AlertCircle, Eye, EyeOff } from "lucide-react";
import InteractiveBackground from "@/components/InteractiveBackground";
import { DEFAULT_AUTH_REDIRECT } from "@/lib/navigation";

function getSafeNextPath(): string {
  try {
    const raw = new URLSearchParams(window.location.search).get("next");
    if (!raw) return DEFAULT_AUTH_REDIRECT;
    const candidate = raw.trim();
    const decoded = decodeURIComponent(candidate);
    if (
      !candidate.startsWith("/") ||
      candidate.startsWith("//") ||
      candidate.includes("\\") ||
      decoded.startsWith("//") ||
      decoded.includes("\\") ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) ||
      candidate === "/login" ||
      candidate.startsWith("/login?") ||
      candidate.startsWith("/login/") ||
      candidate === "/admin" ||
      candidate.startsWith("/admin?") ||
      candidate.startsWith("/admin/") ||
      candidate.startsWith("/api/")
    ) {
      return DEFAULT_AUTH_REDIRECT;
    }
    return candidate;
  } catch {
    return DEFAULT_AUTH_REDIRECT;
  }
}

export default function Login() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState(() =>
    new URLSearchParams(window.location.search).get("error") === "suspended"
      ? "This account is suspended. Contact an administrator."
      : ""
  );
  const [isPending, setIsPending] = useState(false);

  // Confirm active HttpOnly session with server (handles cached/client navigations to /login).
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/me", { credentials: "include", cache: "no-store" })
      .then((res) => {
        if (!cancelled && res.ok) {
          window.location.assign(getSafeNextPath());
        }
      })
      .catch(() => {
        // Stay on login page
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanIdentifier = identifier.trim();
    if (!cleanIdentifier || !password) {
      setErrorMsg("Please fill in both fields");
      return;
    }
    setErrorMsg("");
    setIsPending(true);

    const safeNext = getSafeNextPath();

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          username: cleanIdentifier,
          password,
          next: safeNext,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        token?: string;
        next?: string;
        login?: string;
      } | null;

      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "Invalid credentials");
      }

      // Keep token only for legacy client-side Hasura queries; auth cookie is HttpOnly.
      if (data.token) {
        localStorage.setItem("jwt", data.token);
      }

      // Non-blocking browser password manager integration after verified login.
      try {
        const win = window as unknown as {
          PasswordCredential?: new (init: { id: string; password: string }) => Credential;
        };
        if (
          typeof win.PasswordCredential === "function" &&
          navigator.credentials &&
          typeof navigator.credentials.store === "function"
        ) {
          const credential = new win.PasswordCredential({
            id: cleanIdentifier,
            password,
          });
          void navigator.credentials.store(credential).catch(() => {});
        }
      } catch {
        // Unsupported or blocked by browser settings
      }

      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 1500);
        await Promise.race([
          fetch("/api/notifications/sync-audits", {
            method: "POST",
            credentials: "include",
            signal: controller.signal,
            headers: data.token
              ? {
                  Authorization: `Bearer ${data.token}`,
                  "x-intra-token": data.token,
                }
              : undefined,
          }),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]).finally(() => window.clearTimeout(timeoutId));
      } catch {
        // Non-fatal: background polling will sync notifications on arrival
      }

      toast.success("Login successful!");
      window.location.assign(safeNext);
    } catch (err: any) {
      const msg = err?.message || "Invalid credentials";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="min-h-dvh relative flex items-center justify-center overflow-x-hidden overflow-y-auto px-5 py-8 sm:px-4 sm:py-0">
      <InteractiveBackground />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="w-full max-w-[360px] sm:max-w-md"
      >
        <Card className="rounded-2xl sm:rounded-3xl py-5 gap-5 sm:py-6 sm:gap-6 bg-white/10 backdrop-blur-lg border border-white/20 shadow-xl relative z-10 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-white/5 to-transparent pointer-events-none" />

          <CardHeader className="text-center px-5 py-0 gap-1 sm:px-6 sm:pb-6 sm:pt-8 sm:gap-2 flex flex-col items-center">
            {/* Branding Zone: Premium Logo Lockup */}
            <div className="flex items-center justify-center gap-2.5 sm:gap-3 mb-1.5 sm:mb-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 bg-gradient-to-br from-primary to-primary/70 text-primary-foreground rounded-xl flex items-center justify-center shadow-lg shadow-primary/30 ring-1 ring-foreground/10">
                <Fingerprint className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[0.2em] uppercase text-transparent bg-clip-text bg-gradient-to-br from-foreground to-foreground/50 drop-shadow-sm">
                Nexus
              </h1>
            </div>

            <CardTitle className="text-[22px] leading-tight sm:text-2xl font-semibold tracking-tight text-foreground mt-1.5 sm:mt-4">Welcome Back</CardTitle>
            <CardDescription className="text-[13px] sm:text-sm text-muted-foreground mt-0 sm:mt-2">
              Sign in with your 01Edu credentials
            </CardDescription>
          </CardHeader>

          <CardContent className="px-5 py-0 sm:px-6 sm:pb-8">
            <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-5">
              <div className="space-y-1.5 sm:space-y-2">
                <Label htmlFor="identifier" className="text-[13px] sm:text-sm font-medium text-foreground/80 ml-1">Username / Email</Label>
                <Input
                  id="identifier"
                  name="username"
                  type="text"
                  placeholder="email or username"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                  disabled={isPending}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="rounded-xl h-11 text-base sm:text-sm bg-foreground/5 backdrop-blur-sm border-foreground/10 text-foreground placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:border-primary/50 transition-all"
                  required
                />
              </div>

              <div className="space-y-1.5 sm:space-y-2">
                <Label htmlFor="password" className="text-[13px] sm:text-sm font-medium text-foreground/80 ml-1">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg("");
                    }}
                    disabled={isPending}
                    autoComplete="current-password"
                    className="rounded-xl h-11 pr-10 text-base sm:text-sm bg-foreground/5 backdrop-blur-sm border-foreground/10 text-foreground placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:border-primary/50 transition-all"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    disabled={isPending}
                    className="absolute inset-y-0 right-0 flex items-center justify-center px-3 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-1.5 sm:pt-2 space-y-2.5 sm:space-y-3">
                <AnimatePresence>
                  {errorMsg && (
                    <motion.div
                      initial={{ opacity: 0, y: -10, height: 0 }}
                      animate={{ opacity: 1, y: 0, height: "auto" }}
                      exit={{ opacity: 0, y: -10, height: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <p className="text-xs font-medium leading-tight">
                          {errorMsg}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <Button
                  type="submit"
                  className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg transition-all font-medium text-[15px] sm:text-base"
                  disabled={isPending}
                >
                  {isPending ? (
                    <>
                      <Loader2 className="size-[18px] sm:size-5 animate-spin" />
                      Authenticating...
                    </>
                  ) : (
                    <>
                      <Fingerprint className="size-[18px] sm:size-5" aria-hidden="true" />
                      Sign In
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
