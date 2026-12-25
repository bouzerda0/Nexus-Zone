import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Megaphone,
  Paperclip,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import {
  parseDiscordBlocks,
  sanitizeSafeHttpUrl,
  type DiscordInlineSpan,
} from "@/lib/discord-markdown";

export interface AnnouncementAttachmentItem {
  url: string;
  filename: string;
  contentType: string | null;
}

export interface AnnouncementEmbedItem {
  title: string | null;
  description: string | null;
  url: string | null;
  imageUrl: string | null;
}

export interface AnnouncementItem {
  id: number;
  discordMessageId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  attachments: AnnouncementAttachmentItem[];
  embeds: AnnouncementEmbedItem[];
  publishedAt: string;
  createdAt: string;
}

interface AnnouncementsApiResponse {
  ok?: boolean;
  announcements?: AnnouncementItem[];
  lastSyncedAt?: string | null;
  configured?: boolean;
  rateLimited?: boolean;
  syncWarning?: string;
  syncedCount?: number;
}

const POLL_INTERVAL_MS = 60_000;

function formatRelativeTime(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return "just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function formatExactTime(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return "";
  return new Date(ts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isImageAttachment(att: AnnouncementAttachmentItem): boolean {
  if (att.contentType?.toLowerCase().startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|avif)(?:\?|$)/i.test(att.url || att.filename);
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const jwt = window.localStorage.getItem("jwt");
    if (jwt) headers.Authorization = `Bearer ${jwt}`;
  } catch {
    // Ignore storage access failures
  }
  return headers;
}

function InlineSpans({ spans }: { spans: DiscordInlineSpan[] }) {
  return (
    <span>
      {spans.map((span, idx) => {
        if (span.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
              {span.text}
            </strong>
          );
        }
        if (span.type === "italic") {
          return (
            <em key={idx} className="italic">
              {span.text}
            </em>
          );
        }
        if (span.type === "code") {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-200/80 dark:bg-slate-800 font-mono text-[12px] text-slate-800 dark:text-cyan-300"
            >
              {span.text}
            </code>
          );
        }
        if (span.type === "link") {
          const isRawUrl = /^https?:\/\//i.test(span.label);
          return (
            <a
              key={idx}
              href={span.href}
              target="_blank"
              rel="noopener noreferrer"
              className={`text-cyan-700 dark:text-cyan-400 hover:underline ${
                isRawUrl ? "break-all" : "break-words"
              }`}
            >
              {span.label}
            </a>
          );
        }
        const segments = span.text.split("\n");
        if (segments.length === 1) {
          return <span key={idx}>{segments[0]}</span>;
        }
        return (
          <span key={idx}>
            {segments.flatMap((segment, segIdx) =>
              segIdx < segments.length - 1
                ? [
                    <span key={`${idx}-${segIdx}-t`}>{segment}</span>,
                    <br key={`${idx}-${segIdx}-br`} />,
                  ]
                : [<span key={`${idx}-${segIdx}-t`}>{segment}</span>]
            )}
          </span>
        );
      })}
    </span>
  );
}

function DiscordMarkdownBody({ text }: { text: string }) {
  const blocks = parseDiscordBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200 break-words">
      {blocks.map((block, idx) => {
        if (block.type === "code") {
          return (
            <pre
              key={idx}
              className="p-3 rounded-lg bg-slate-900 dark:bg-slate-950 border border-slate-800 text-slate-100 font-mono text-xs overflow-x-auto"
            >
              <code>{block.code}</code>
            </pre>
          );
        }
        if (block.type === "list") {
          return (
            <ul
              key={idx}
              className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-200"
            >
              {block.items.map((itemSpans, itemIdx) => (
                <li key={itemIdx}>
                  <InlineSpans spans={itemSpans} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx} className="m-0">
            <InlineSpans spans={block.spans} />
          </p>
        );
      })}
    </div>
  );
}

function ResilientAttachmentImage({
  attachment,
}: {
  attachment: AnnouncementAttachmentItem;
}) {
  const [failed, setFailed] = useState(false);
  const safeUrl = sanitizeSafeHttpUrl(attachment.url);
  if (!safeUrl) return null;

  if (failed) {
    return (
      <a
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/60 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline"
      >
        <Paperclip size={13} aria-hidden="true" />
        <span>{attachment.filename || "Open image attachment"}</span>
        <ExternalLink size={12} aria-hidden="true" />
      </a>
    );
  }

  return (
    <a
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 max-w-full w-fit"
    >
      <img
        src={safeUrl}
        alt={attachment.filename || "Announcement image"}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="max-h-72 w-auto max-w-full object-contain block"
      />
    </a>
  );
}

function ResilientEmbedImage({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const safeUrl = sanitizeSafeHttpUrl(url);
  if (!safeUrl || failed) return null;

  return (
    <img
      src={safeUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className="mt-2.5 max-h-56 w-auto max-w-full rounded-md object-contain border border-slate-200 dark:border-slate-800"
    />
  );
}

function AuthorAvatar({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const safeUrl = sanitizeSafeHttpUrl(avatarUrl);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "Z1";

  if (!safeUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={safeUrl}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
    />
  );
}

export default function AnnouncementsFeed() {
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean>(true);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const activeAbortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const fetchAnnouncements = useCallback(async (options?: { silent?: boolean }) => {
    activeAbortRef.current?.abort("superseded");
    const controller = new AbortController();
    activeAbortRef.current = controller;

    if (!options?.silent && !hasLoadedOnceRef.current) {
      setIsLoading(true);
    }

    try {
      const res = await fetch("/api/announcements", {
        method: "GET",
        signal: controller.signal,
        credentials: "include",
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        if (!hasLoadedOnceRef.current) {
          setSyncWarning("Unable to load campus announcements right now.");
        }
        return;
      }

      const data = (await res.json()) as AnnouncementsApiResponse;
      const list = Array.isArray(data.announcements) ? data.announcements : [];
      setAnnouncements(list);
      setLastSyncedAt(data.lastSyncedAt ?? null);
      if (typeof data.configured === "boolean") {
        setConfigured(data.configured);
      }
      setSyncWarning(data.syncWarning ?? null);
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (
        controller.signal.aborted ||
        (typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError")
      ) {
        return;
      }
      if (!hasLoadedOnceRef.current) {
        setSyncWarning("Network error while loading announcements.");
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let intervalId: number | null = null;

    const startInterval = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchAnnouncements({ silent: true });
        }
      }, POLL_INTERVAL_MS);
    };

    const stopInterval = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void fetchAnnouncements({ silent: true });
        startInterval();
      } else {
        stopInterval();
      }
    };

    if (document.visibilityState === "visible") {
      void fetchAnnouncements();
      startInterval();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      stopInterval();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      activeAbortRef.current?.abort("unmount");
      activeAbortRef.current = null;
    };
  }, [fetchAnnouncements]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/announcements/sync", {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        toast.error("Unable to refresh announcements right now.");
        return;
      }
      const data = (await res.json()) as AnnouncementsApiResponse;
      const list = Array.isArray(data.announcements) ? data.announcements : [];
      setAnnouncements(list);
      setLastSyncedAt(data.lastSyncedAt ?? null);
      if (typeof data.configured === "boolean") {
        setConfigured(data.configured);
      }
      setSyncWarning(data.syncWarning ?? null);

      if (data.syncWarning) {
        toast.warning(data.syncWarning);
      } else {
        toast.success("Announcements synced.");
      }
    } catch {
      toast.error("Network error syncing announcements.");
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <section
      aria-label="Discord Announcements Feed"
      data-testid="announcements-feed"
      className="bg-white/75 dark:bg-slate-900/45 border border-slate-200 dark:border-slate-800 backdrop-blur-md rounded-2xl p-4 md:p-6"
    >
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-cyan-700 dark:text-cyan-400 shrink-0">
            <Megaphone size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg md:text-xl font-semibold text-slate-900 dark:text-white leading-tight truncate">
              Announcements
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-1.5">
              <span>Discord feed</span>
              {lastSyncedAt && (
                <span
                  title={formatExactTime(lastSyncedAt)}
                  className="inline-flex items-center gap-1.5"
                >
                  <span aria-hidden="true">·</span>
                  <span>
                    <span className="hidden sm:inline">Updated </span>
                    {formatRelativeTime(lastSyncedAt)}
                  </span>
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="announcements-refresh-button"
          onClick={() => void handleRefresh()}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw
            size={13}
            className={isRefreshing ? "animate-spin" : ""}
            aria-hidden="true"
          />
          <span>{isRefreshing ? "Refreshing" : "Refresh"}</span>
        </button>
      </div>

      {syncWarning && (
        <div
          data-testid="announcements-warning"
          className="mb-4 px-3.5 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-2.5"
        >
          <AlertTriangle
            size={15}
            className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
            {syncWarning}
          </p>
        </div>
      )}

      {isLoading && announcements.length === 0 ? (
        <div data-testid="announcements-loading" className="space-y-3">
          {[0, 1].map((skeleton) => (
            <div
              key={skeleton}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/35 p-4 animate-pulse"
            >
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-3.5 w-32 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-2.5 w-24 rounded bg-slate-200 dark:bg-slate-800" />
                </div>
              </div>
              <div className="space-y-2">
                <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : announcements.length === 0 ? (
        <div
          data-testid="announcements-empty"
          className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/30 px-5 py-10 text-center"
        >
          <Megaphone
            size={22}
            className="mx-auto mb-2.5 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            No announcements cached yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            {configured
              ? "Click Refresh to fetch the latest messages from Discord."
              : "Configure DISCORD_BOT_TOKEN in the server environment or system_config to sync messages."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {announcements.map((item) => {
            const imageAttachments = (item.attachments || []).filter(isImageAttachment);
            const fileAttachments = (item.attachments || []).filter(
              (att) => !isImageAttachment(att)
            );
            const exactTime = formatExactTime(item.publishedAt);
            const relTime = formatRelativeTime(item.publishedAt);

            return (
              <article
                key={item.discordMessageId}
                data-testid={`announcement-card-${item.discordMessageId}`}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 p-4"
              >
                <header className="flex items-center gap-3 mb-2.5">
                  <AuthorAvatar name={item.authorName} avatarUrl={item.authorAvatar} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {item.authorName}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Discord Announcement
                      </span>
                    </div>
                    <time
                      dateTime={item.publishedAt}
                      title={exactTime}
                      className="block text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5"
                    >
                      {relTime}
                      {exactTime ? ` · ${exactTime}` : ""}
                    </time>
                  </div>
                </header>

                {item.content && <DiscordMarkdownBody text={item.content} />}

                {item.embeds && item.embeds.length > 0 && (
                  <div className="mt-3 space-y-2.5">
                    {item.embeds.map((embed, embIdx) => {
                      const safeEmbedUrl = sanitizeSafeHttpUrl(embed.url);
                      return (
                        <div
                          key={embIdx}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/75 p-3"
                        >
                          {embed.title && (
                            <div className="mb-1">
                              {safeEmbedUrl ? (
                                <a
                                  href={safeEmbedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-700 dark:text-cyan-400 hover:underline"
                                >
                                  <span>{embed.title}</span>
                                  <ExternalLink size={12} aria-hidden="true" />
                                </a>
                              ) : (
                                <h3 className="text-sm font-semibold text-slate-900 dark:text-white m-0">
                                  {embed.title}
                                </h3>
                              )}
                            </div>
                          )}
                          {embed.description && (
                            <DiscordMarkdownBody text={embed.description} />
                          )}
                          {embed.imageUrl && (
                            <ResilientEmbedImage
                              url={embed.imageUrl}
                              alt={embed.title || "Announcement preview"}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {imageAttachments.length > 0 && (
                  <div className="mt-3 flex flex-col gap-2.5">
                    {imageAttachments.map((att, attIdx) => (
                      <ResilientAttachmentImage key={attIdx} attachment={att} />
                    ))}
                  </div>
                )}

                {fileAttachments.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {fileAttachments.map((att, attIdx) => {
                      const safeUrl = sanitizeSafeHttpUrl(att.url);
                      if (!safeUrl) return null;
                      return (
                        <a
                          key={attIdx}
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/75 dark:bg-slate-900/70 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Paperclip size={12} aria-hidden="true" />
                          <span>{att.filename}</span>
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
