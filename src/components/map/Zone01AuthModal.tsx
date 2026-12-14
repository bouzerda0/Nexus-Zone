import { useState } from "react";
import { AlertCircle, Loader2, Lock } from "lucide-react";
import type {
  CampusMapStateResponse,
  ProfileLoginResponse,
} from "@contracts/nexus-map";

interface Zone01AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (
    user: string,
    mapState?: CampusMapStateResponse,
    mapSessionToken?: string
  ) => void;
}

const ZONE01_SIGNIN_URL = "https://learn.zone01oujda.ma/api/auth/signin";

function extractJwtToken(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  let candidate = "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === "string") {
      candidate = parsed.trim();
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const val = obj.jwt ?? obj.token ?? obj.accessToken ?? obj.access_token;
      if (typeof val === "string") candidate = val.trim();
    }
  } catch {
    candidate = trimmed.replace(/^"+|"+$/g, "").trim();
  }

  const parts = candidate.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  return candidate;
}

export function Zone01AuthModal({ open, onClose, onAuthenticated }: Zone01AuthModalProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMsg("Enter both your Zone01 Oujda username and password.");
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const authRes = await fetch(ZONE01_SIGNIN_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${trimmedUser}:${password}`)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      });

      if (authRes.status === 401 || authRes.status === 400) {
        setErrorMsg("Invalid Zone01 Oujda username or password.");
        return;
      }

      if (!authRes.ok) {
        setErrorMsg(`Zone01 authentication failed (HTTP ${authRes.status}).`);
        return;
      }

      const jwt = extractJwtToken(await authRes.text());
      if (!jwt) {
        setErrorMsg("Zone01 did not return a valid session token.");
        return;
      }

      const response = await fetch("/api/map/zone01-login", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          username: trimmedUser,
          password,
          jwt,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as Partial<ProfileLoginResponse> & {
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        setErrorMsg(
          ("message" in payload && payload.message) ||
            payload.error ||
            "Unable to sync Zone01 Oujda campus map."
        );
        return;
      }

      setPassword("");
      setErrorMsg(null);
      onAuthenticated(
        payload.user || trimmedUser,
        payload.mapState,
        payload.mapSessionToken
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while signing into Zone01 Oujda."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zone01-auth-modal-title"
        data-testid="zone01-auth-modal"
        className="relative w-full max-w-[440px] rounded-2xl border border-white/12 bg-slate-900/90 backdrop-blur-xl shadow-2xl p-6 sm:p-7 text-slate-100"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sync modal"
          className="absolute top-3 right-3 h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          ×
        </button>

        <div className="mb-5 pr-8">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center text-cyan-400 mb-4">
            <Lock size={18} aria-hidden="true" />
          </div>
          <h2
            id="zone01-auth-modal-title"
            className="text-xl font-semibold tracking-tight text-white"
          >
            Sync Nexus Map
          </h2>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            Sign in with your Zone01 Oujda credentials to sync the live cluster map for all students.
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
              placeholder="Zone01 username"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-950/80 border border-white/10 text-sm text-white placeholder:text-slate-500 outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all"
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
              className="w-full h-11 px-3.5 rounded-xl bg-slate-950/80 border border-white/10 text-sm text-white placeholder:text-slate-500 outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all"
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
                <span>Syncing Map...</span>
              </>
            ) : (
              <span>Sign In &amp; Sync</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
