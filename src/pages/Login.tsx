import { useState } from "react";

import { motion, AnimatePresence } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Fingerprint, AlertCircle } from "lucide-react";
import InteractiveBackground from "@/components/InteractiveBackground";
import { Navigate } from "react-router";
import { DEFAULT_AUTH_REDIRECT } from "@/lib/navigation";

export default function Login() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isPending, setIsPending] = useState(false);

  // If JWT already exists, redirect to Hub
  const hasToken = !!localStorage.getItem("jwt");
  if (hasToken) {
    return <Navigate to={DEFAULT_AUTH_REDIRECT} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!identifier || !password) {
      setErrorMsg("Please fill in both fields");
      return;
    }
    setErrorMsg("");
    setIsPending(true);

    try {
      const response = await fetch(
        "https://learn.zone01oujda.ma/api/auth/signin",
        {
          method: "POST",
          headers: {
            Authorization: "Basic " + btoa(identifier + ":" + password),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );

      if (!response.ok) {
        throw new Error("Invalid credentials");
      }

      // Zone 01 returns the JWT as a raw quoted string or JSON
      const text = await response.text();
      let token = "";
      try {
        const parsed = JSON.parse(text);
        token = typeof parsed === "string" ? parsed : parsed.jwt || parsed.token || "";
      } catch {
        token = text.replace(/"/g, "");
      }

      if (!token) {
        throw new Error("No token received from server");
      }

      localStorage.setItem("jwt", token);

      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 1500);
        await Promise.race([
          fetch("/api/notifications/sync-audits", {
            method: "POST",
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${token}`,
              "x-intra-token": token,
            },
          }),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]).finally(() => window.clearTimeout(timeoutId));
      } catch {
        // Non-fatal: background polling will sync notifications on arrival
      }

      toast.success("Login successful!");
      window.location.replace(DEFAULT_AUTH_REDIRECT);
    } catch (err: any) {
      const msg = err?.message || "Invalid credentials";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center overflow-hidden">
      <InteractiveBackground />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="w-full max-w-md px-4"
      >
        <Card className="rounded-3xl bg-white/10 backdrop-blur-lg border border-white/20 shadow-xl relative z-10 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-white/5 to-transparent pointer-events-none" />

          <CardHeader className="text-center pb-6 pt-8 flex flex-col items-center">
            {/* Branding Zone: Premium Logo Lockup */}
            <div className="flex items-center justify-center gap-3 mb-2">
              <div className="w-10 h-10 bg-gradient-to-br from-primary to-primary/70 text-primary-foreground rounded-xl flex items-center justify-center shadow-lg shadow-primary/30 ring-1 ring-foreground/10">
                <Fingerprint className="w-6 h-6" />
              </div>
              <h1 className="text-3xl font-extrabold tracking-[0.2em] uppercase text-transparent bg-clip-text bg-gradient-to-br from-foreground to-foreground/50 drop-shadow-sm">
                Nexus
              </h1>
            </div>

            <CardTitle className="text-2xl font-semibold tracking-tight text-foreground mt-4">Welcome Back</CardTitle>
            <CardDescription className="text-muted-foreground mt-2">
              Sign in with your 01Edu credentials
            </CardDescription>
          </CardHeader>

          <CardContent className="pb-8">
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="identifier" className="text-sm font-medium text-foreground/80 ml-1">Username / Email</Label>
                <Input
                  id="identifier"
                  type="text"
                  placeholder="email or username"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                  disabled={isPending}
                  autoComplete="off"
                  className="rounded-xl h-11 bg-foreground/5 backdrop-blur-sm border-foreground/10 text-foreground placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:border-primary/50 transition-all"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password" className="text-sm font-medium text-foreground/80 ml-1">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                  disabled={isPending}
                  autoComplete="new-password"
                  className="rounded-xl h-11 bg-foreground/5 backdrop-blur-sm border-foreground/10 text-foreground placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:border-primary/50 transition-all"
                  required
                />
              </div>

              <div className="pt-2 space-y-3">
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
                  className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg transition-all font-medium text-base"
                  disabled={isPending}
                >
                  {isPending ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      Authenticating...
                    </>
                  ) : (
                    "Sign In"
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
