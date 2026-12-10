import { useEffect, useState } from "react";
import { AlertCircle, ChevronDown, Loader2, Lock, X } from "lucide-react";

interface Zone01AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
}

export function Zone01AuthModal({
  open,
  onClose,
  onAuthenticated,
}: Zone01AuthModalProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [cookieValue, setCookieValue] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSyncingCookie, setIsSyncingCookie] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMsg("Enter both your 01 profile username and password.");
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/map/zone01-login", {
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
        code?: string;
        message?: string;
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        if (payload.code === "CLOUDFLARE_CHALLENGE") {
          setFallbackOpen(true);
        }
        setErrorMsg(
          payload.message ||
            payload.error ||
            "Authentication failed. Verify your 01 profile credentials."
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
          : "Network error while signing into profile.zone01oujda.ma."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCookieSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCookie = cookieValue.trim();
    if (!trimmedCookie) {
      setErrorMsg("Paste your ZONE01_COOKIE value first.");
      return;
    }

    setErrorMsg(null);
    setIsSyncingCookie(true);

    try {
      const response = await fetch("/api/map/zone01-cookie", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cookie: trimmedCookie }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        message?: string;
      };

      if (!response.ok || !payload.ok) {
        setErrorMsg(
          payload.message || "Unable to sync seat map with the provided cookie."
        );
        return;
      }

      setCookieValue("");
      setErrorMsg(null);
      onAuthenticated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while syncing with cookie."
      );
    } finally {
      setIsSyncingCookie(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zone01-auth-modal-title"
        data-testid="zone01-auth-modal"
        className="relative w-full max-w-[420px] rounded-2xl border border-white/12 bg-slate-900/90 backdrop-blur-xl shadow-2xl p-6 text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication modal"
          className="absolute right-4 top-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <X size={16} aria-hidden="true" />
        </button>

        <div className="mb-5 pr-8">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center text-cyan-400 mb-3.5">
            <Lock size={18} aria-hidden="true" />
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
              disabled={isSubmitting || isSyncingCookie}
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
              disabled={isSubmitting || isSyncingCookie}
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
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isSyncingCookie}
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

        {/* Collapsible Fallback for Cloudflare Turnstile */}
        <div className="mt-5 pt-4 border-t border-white/[0.08]">
          <button
            type="button"
            aria-expanded={fallbackOpen}
            onClick={() => setFallbackOpen((prev) => !prev)}
            data-testid="zone01-fallback-toggle"
            className="w-full flex items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            <span>Cloudflare blocked? Use cookie or CLI fallback</span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={`transition-transform ${fallbackOpen ? "rotate-180" : ""}`}
            />
          </button>

          {fallbackOpen && (
            <div
              data-testid="zone01-fallback-panel"
              className="mt-3 space-y-3 text-xs text-slate-400"
            >
              <p className="leading-relaxed">
                Paste your <code className="font-mono text-slate-200">ZONE01_COOKIE</code> (<code className="font-mono text-slate-300">talent_session_token=...</code>) or run{" "}
                <code className="font-mono text-cyan-300">npm run map:sync</code> from a campus or residential terminal.
              </p>
              <form onSubmit={handleCookieSync} className="space-y-2.5">
                <input
                  type="text"
                  value={cookieValue}
                  onChange={(e) => {
                    setCookieValue(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  disabled={isSyncingCookie || isSubmitting}
                  data-testid="zone01-cookie-input"
                  aria-label="ZONE01_COOKIE"
                  placeholder="talent_session_token=..."
                  className="w-full h-9 px-3 rounded-lg bg-slate-950/75 border border-white/10 text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400/70"
                />
                <button
                  type="submit"
                  disabled={isSyncingCookie || isSubmitting}
                  data-testid="zone01-cookie-submit"
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSyncingCookie ? (
                    <>
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      <span>Syncing Cookie...</span>
                    </>
                  ) : (
                    <span>Sync with Cookie</span>
                  )}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
