import { useState } from "react";
import { AlertCircle, Check, ChevronDown, Copy, Loader2, Lock } from "lucide-react";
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

const CONSOLE_COPY_SNIPPET = `copy(await (await fetch("/map")).text())`;
const BOOKMARKLET = `javascript:(async()=>{try{const h=await(await fetch('/map')).text();const r=await fetch('https://www.nexus-01.xyz/api/map/push-snapshot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({html:h})});const d=await r.json().catch(()=>({}));alert(r.ok?'Nexus Map synced for all students!':'Sync failed: '+(d.error||r.status));}catch(e){alert('Sync failed: '+(e&&e.message?e.message:e));}})()`;

export function Zone01AuthModal({ open, onClose, onAuthenticated }: Zone01AuthModalProps) {
  const [mode, setMode] = useState<"signin" | "token">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tokenValue, setTokenValue] = useState("");
  const [fallbackTab, setFallbackTab] = useState<"source" | "cookie">("source");
  const [rawSource, setRawSource] = useState("");
  const [cookieValue, setCookieValue] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSyncingFallback, setIsSyncingFallback] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fallbackOpen, setFallbackOpen] = useState(false);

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

      const payload = (await response.json().catch(() => ({}))) as Partial<ProfileLoginResponse> & {
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        if ("code" in payload && payload.code === "CLOUDFLARE_CHALLENGE") {
          setFallbackOpen(true);
        }
        setErrorMsg(
          ("message" in payload && payload.message) ||
            payload.error ||
            "Invalid Zone01 profile username or password."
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
          : "Network error while signing into profile.zone01oujda.ma."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSourceImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rawSource.trim();
    if (!trimmed) {
      setErrorMsg("Paste the HTML or RSC payload from profile.zone01oujda.ma/map first.");
      return;
    }

    setErrorMsg(null);
    setIsSyncingFallback(true);

    try {
      const token = localStorage.getItem("jwt");
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch("/api/map/import", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ rawText: trimmed }),
      });

      const payload = (await response.json().catch(() => ({}))) as Partial<ProfileLoginResponse> & {
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        if (response.status === 401) {
          setErrorMsg(
            "Your Nexus Intra session expired. Sign out and log back into Nexus, then re-import the map snapshot."
          );
          return;
        }
        setErrorMsg(
          ("message" in payload && payload.message) ||
            payload.error ||
            "Could not extract Zone01 seat data from the pasted snapshot."
        );
        return;
      }

      setRawSource("");
      setErrorMsg(null);
      onAuthenticated(
        payload.user || "profile-sync",
        payload.mapState,
        payload.mapSessionToken
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while importing profile map snapshot."
      );
    } finally {
      setIsSyncingFallback(false);
    }
  };

  const handleCookieSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCookie = cookieValue.trim();
    if (!trimmedCookie) {
      setErrorMsg("Paste your profile talent_session_token cookie first.");
      return;
    }

    setErrorMsg(null);
    setIsSyncingFallback(true);

    try {
      const response = await fetch("/api/map/zone01-cookie", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cookie: trimmedCookie }),
      });

      const payload = (await response.json().catch(() => ({}))) as Partial<ProfileLoginResponse> & {
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        setErrorMsg(
          ("message" in payload && payload.message) ||
            payload.error ||
            "Unable to fetch seat map from profile.zone01oujda.ma with this cookie."
        );
        return;
      }

      setCookieValue("");
      setErrorMsg(null);
      onAuthenticated(
        payload.user || "profile-cookie",
        payload.mapState,
        payload.mapSessionToken
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while syncing with profile cookie."
      );
    } finally {
      setIsSyncingFallback(false);
    }
  };

  const handleTokenSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedToken = tokenValue.trim().replace(/^"+|"+$/g, "");
    if (!trimmedToken) {
      setErrorMsg("Paste your hasura-jwt-token from profile.zone01oujda.ma first.");
      return;
    }

    setErrorMsg(null);
    setIsSyncingFallback(true);

    try {
      const response = await fetch("/api/map/zone01-cookie", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: trimmedToken }),
      });

      const payload = (await response.json().catch(() => ({}))) as Partial<ProfileLoginResponse> & {
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        setErrorMsg(
          ("message" in payload && payload.message) ||
            payload.error ||
            "Unable to sync map with the provided Intra token."
        );
        return;
      }

      setTokenValue("");
      setErrorMsg(null);
      onAuthenticated(
        payload.user || "profile-token",
        payload.mapState,
        payload.mapSessionToken
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while syncing with Intra token."
      );
    } finally {
      setIsSyncingFallback(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(CONSOLE_COPY_SNIPPET);
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md"
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zone01-auth-modal-title"
        data-testid="zone01-auth-modal"
        className="relative w-full max-w-[460px] max-h-[90vh] overflow-y-auto rounded-2xl border border-white/12 bg-slate-900/90 backdrop-blur-xl shadow-2xl p-6 sm:p-7 text-slate-100"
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
            The live map is shared for all students. If it&apos;s stale, sync it once and everyone sees the update.
          </p>
        </div>

        <div className="mb-5 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.06] p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300 mb-2">1-click bookmarklet (recommended)</p>
          <p className="text-xs text-slate-300 leading-relaxed mb-3">
            Drag this button to your bookmarks bar. On <span className="text-slate-100">profile.zone01oujda.ma/map</span>, click it once to sync the global map for everyone.
          </p>
          <a
            href={BOOKMARKLET}
            onClick={(e) => e.preventDefault()}
            draggable
            data-testid="map-bookmarklet"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold cursor-grab active:cursor-grabbing select-none"
            title="Drag to bookmarks bar"
          >
            Sync Nexus Map
          </a>
        </div>

        <div className="mb-4 flex items-center gap-1.5 border-b border-white/[0.08] pb-2">
          <button
            type="button"
            onClick={() => { setMode("signin"); setErrorMsg(null); }}
            data-testid="zone01-mode-signin"
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              mode === "signin"
                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Profile Sign-In
          </button>
          <button
            type="button"
            onClick={() => { setMode("token"); setErrorMsg(null); }}
            data-testid="zone01-mode-token"
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              mode === "token"
                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Paste Intra Token
          </button>
        </div>

        {mode === "signin" ? (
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
              disabled={isSubmitting || isSyncingFallback}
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
              disabled={isSubmitting || isSyncingFallback}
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
            disabled={isSubmitting || isSyncingFallback}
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
        ) : (
        <form onSubmit={handleTokenSync} className="space-y-4">
          <p className="text-xs text-slate-400 leading-relaxed">
            Paste your <code className="font-mono text-slate-200">hasura-jwt-token</code> from{" "}
            <a href="https://profile.zone01oujda.ma" target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline hover:text-cyan-200">profile.zone01oujda.ma</a>{" "}
            (DevTools → Application/Storage → Cookies, or local storage where available). This syncs occupancy directly without server-side password sign-in.
          </p>
          <div>
            <label htmlFor="zone01-token" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase mb-1.5">
              INTRA TOKEN (JWT)
            </label>
            <textarea
              id="zone01-token"
              data-testid="zone01-token-input"
              rows={4}
              value={tokenValue}
              onChange={(e) => { setTokenValue(e.target.value); if (errorMsg) setErrorMsg(null); }}
              disabled={isSubmitting || isSyncingFallback}
              placeholder="Paste hasura-jwt-token here..."
              className="w-full p-3 rounded-xl bg-slate-950/80 border border-white/10 text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all resize-none"
            />
          </div>

          {errorMsg && (
            <div role="alert" data-testid="zone01-auth-error" className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-200 leading-relaxed">
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isSyncingFallback}
            data-testid="zone01-token-submit"
            className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold transition-colors disabled:opacity-55 cursor-pointer"
          >
            {isSyncingFallback ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                <span>Syncing Map...</span>
              </>
            ) : (
              <span>Sync With Token</span>
            )}
          </button>
        </form>
        )}

        {/* Collapsible Fallback when Cloudflare blocks the server IP */}
        <div className="mt-5 pt-4 border-t border-white/[0.08]">
          <button
            type="button"
            aria-expanded={fallbackOpen}
            onClick={() => setFallbackOpen((prev) => !prev)}
            data-testid="zone01-fallback-toggle"
            className="w-full flex items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            <span>Cloudflare blocked this server IP? Manual sync options</span>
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
              <div className="flex items-center gap-1.5 border-b border-white/[0.08] pb-2">
                <button
                  type="button"
                  onClick={() => setFallbackTab("source")}
                  data-testid="zone01-fallback-tab-source"
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    fallbackTab === "source"
                      ? "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Map Page Source
                </button>
                <button
                  type="button"
                  onClick={() => setFallbackTab("cookie")}
                  data-testid="zone01-fallback-tab-cookie"
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    fallbackTab === "cookie"
                      ? "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Session Cookie (Proxy)
                </button>
              </div>

              {fallbackTab === "source" ? (
                <form onSubmit={handleSourceImport} className="space-y-2.5">
                  <p className="leading-relaxed">
                    Open{" "}
                    <a
                      href="https://profile.zone01oujda.ma/map"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-cyan-300 underline hover:text-cyan-200 font-medium"
                    >
                      profile.zone01oujda.ma/map
                    </a>{" "}
                    in your browser, press{" "}
                    <code className="font-mono text-slate-200">Ctrl+U</code> (View Source) or run this in DevTools Console, then paste below:
                  </p>
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-white/10">
                    <code className="flex-1 font-mono text-[11px] text-cyan-300 truncate">
                      {CONSOLE_COPY_SNIPPET}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopySnippet}
                      aria-label="Copy browser console command"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-slate-200 cursor-pointer shrink-0"
                    >
                      {copiedSnippet ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedSnippet ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={rawSource}
                    onChange={(e) => {
                      setRawSource(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    disabled={isSyncingFallback || isSubmitting}
                    data-testid="zone01-source-input"
                    aria-label="Profile map page source"
                    placeholder="Paste HTML / RSC response from profile.zone01oujda.ma/map..."
                    className="w-full p-2.5 rounded-lg bg-slate-950/80 border border-white/10 text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400/70 resize-none"
                  />
                  <button
                    type="submit"
                    disabled={isSyncingFallback || isSubmitting}
                    data-testid="zone01-source-submit"
                    className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isSyncingFallback ? (
                      <>
                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        <span>Importing Map...</span>
                      </>
                    ) : (
                      <span>Import Map Snapshot</span>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleCookieSync} className="space-y-2.5">
                  <p className="leading-relaxed">
                    Requires <code className="font-mono text-slate-200">ZONE01_PROXY_URL</code> on datacenter hosts. Paste your{" "}
                    <code className="font-mono text-slate-200">talent_session_token</code> cookie from{" "}
                    <span className="text-slate-200">profile.zone01oujda.ma</span>.
                  </p>
                  <input
                    type="text"
                    value={cookieValue}
                    onChange={(e) => {
                      setCookieValue(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    disabled={isSyncingFallback || isSubmitting}
                    data-testid="zone01-cookie-input"
                    aria-label="Profile cookie"
                    placeholder="talent_session_token=..."
                    className="w-full h-9 px-3 rounded-lg bg-slate-950/80 border border-white/10 text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400/70"
                  />
                  <button
                    type="submit"
                    disabled={isSyncingFallback || isSubmitting}
                    data-testid="zone01-cookie-submit"
                    className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isSyncingFallback ? (
                      <>
                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        <span>Fetching Map...</span>
                      </>
                    ) : (
                      <span>Sync with Cookie</span>
                    )}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
