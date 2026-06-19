import { useState } from "react";

import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/providers/trpc";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Fingerprint, AlertCircle } from "lucide-react";
import InteractiveBackground from "@/components/InteractiveBackground";
import { useAuth } from "@/hooks/useAuth";
import { Navigate } from "react-router";

export default function Login() {
  const { isAuthenticated, isLoading } = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loginMutation = trpc.auth.login.useMutation({
    onSuccess: (data) => {
      console.log('Response:', data);
      toast.success("Login successful!");
      // Using both for maximum reliability: navigate for SPA transition, 
      // but window.location effectively clears unknown stale auth state if needed.
      // navigate("/"); 
      window.location.replace("/hub");
    },
    onError: (error) => {
      console.error('Login Error:', error);
      setErrorMsg(error.message || "Invalid credentials");
      toast.error(error.message || "Invalid credentials");
    },
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin"
          style={{ borderTopColor: "#6C5CE7", borderRightColor: "#A29BFE" }} />
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to="/hub" replace />;
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const data = { identifier, password };
    console.log('Submitting...', { identifier, password: '***' });

    if (!identifier || !password) {
      setErrorMsg("Please fill in both fields");
      return;
    }
    setErrorMsg("");

    loginMutation.mutate(data);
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
                  disabled={loginMutation.isPending}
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
                  disabled={loginMutation.isPending}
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
                  disabled={loginMutation.isPending}
                >
                  {loginMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      Authenticating...
                    </>
                  ) : (
                    "Sign In"
                  )}
                </Button>
                
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t border-foreground/10" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-transparent px-2 text-muted-foreground">Or</span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    localStorage.setItem("is_demo_mode", "true");
                    localStorage.setItem("auth_token", "demo-fake-token");
                    window.location.replace("/hub");
                  }}
                  className="w-full h-11 rounded-xl bg-white/5 border-white/10 hover:bg-white/10 text-foreground shadow-sm transition-all font-medium text-base"
                >
                  Explore Demo
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
