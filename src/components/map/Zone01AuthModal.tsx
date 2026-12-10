import { useState } from "react";
import { AlertCircle, Loader2, Lock } from "lucide-react";

interface Zone01AuthModalProps {
  open: boolean;
  onAuthenticated: () => void;
}

export function Zone01AuthModal({
  open,
  onAuthenticated,
}: Zone01AuthModalProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMsg("Enter both your username and password.");
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/map/intra-login", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          username: trimmedUser,
          password,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        setErrorMsg(
          payload.message ||
            payload.error ||
            "Authentication failed. Verify your credentials."
        );
        return;
      }

      setPassword("");
      setErrorMsg(null);
      onAuthenticated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while signing in."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md"
      data-testid="zone01-auth-modal"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zone01-auth-modal-title"
        className="relative w-full max-w-[420px] rounded-2xl border border-white/12 bg-slate-900/95 backdrop-blur-xl shadow-2xl p-6 text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-6">
          <div className="w-11 h-11 rounded-xl bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center text-cyan-400 mb-4">
            <Lock size={20} aria-hidden="true" />
          </div>
          <h2
            id="zone01-auth-modal-title"
            className="text-xl font-semibold tracking-tight text-white"
          >
            Authentication Required
          </h2>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            Sign in with your 01 profile credentials to view the seat map.
          </p>
        </div>

        <form onSubmit={handleLoginSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="zone01-username"
              className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase mb-1.5"
            >
              USERNAME
            </label>
            <input
              id="zone01-username"
              data-testid="zone01-username-input"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              disabled={isSubmitting}
              placeholder="e.g. abouzerd"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-950/75 border border-white/10 text-sm text-white placeholder:text-slate-500 outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all"
            />
          </div>

          <div>
            <label
              htmlFor="zone01-password"
              className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase mb-1.5"
            >
              PASSWORD
            </label>
            <input
              id="zone01-password"
              data-testid="zone01-password-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              disabled={isSubmitting}
              placeholder="••••••••"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-950/75 border border-white/10 text-sm text-white placeholder:text-slate-500 outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              data-testid="zone01-auth-error"
              className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-200 leading-relaxed"
            >
              <AlertCircle
                size={15}
                className="shrink-0 mt-0.5 text-rose-400"
                aria-hidden="true"
              />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            data-testid="zone01-signin-submit"
            className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold transition-colors disabled:opacity-55 cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                <span>Signing In...</span>
              </>
            ) : (
              <span>Sign In</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
