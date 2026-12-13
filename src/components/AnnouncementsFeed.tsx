import { useCallback, useEffect, useRef, useState } from "react";
import { Megaphone, RefreshCw, MessageSquare, ExternalLink } from "lucide-react";
import { renderInlineMarkdown, splitCodeBlocks } from "@/lib/discord-markdown";

export interface AnnouncementDto {
  id: number;
  discordMessageId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  attachments: Array<{ url: string; filename: string; contentType?: string }>;
  embeds: Array<{ title?: string; description?: string; url?: string; imageUrl?: string }>;
  publishedAt: string;
  createdAt: string;
}

interface AnnouncementsResponse {
  ok: boolean;
  announcements: AnnouncementDto[];
  lastSyncedAt: string | null;
  sync?: { reason: string; message?: string };
}

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Date.now() - then;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function exactTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function AnnouncementBody({ content }: { content: string }) {
  const blocks = splitCodeBlocks(content);
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-300">
      {blocks.map((block, i) =>
        block.kind === "code" ? (
          <pre
            key={i}
            className="overflow-x-auto rounded-lg border border-slate-700/60 bg-black/50 p-3 font-mono text-xs text-cyan-100"
          >
            <code>{block.code}</code>
          </pre>
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            {renderInlineMarkdown(block.text)}
          </p>
        )
      )}
    </div>
  );
}

function AnnouncementCard({ item }: { item: AnnouncementDto }) {
  return (
    <article className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4 transition-colors hover:border-slate-600">
      <header className="flex items-center gap-3">
        {item.authorAvatar ? (
          <img
            src={item.authorAvatar}
            alt=""
            className="h-9 w-9 rounded-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-500/20 text-teal-300">
            <Megaphone size={16} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{item.authorName}</p>
          <p className="text-xs text-slate-500" title={exactTime(item.publishedAt)}>
            {relativeTime(item.publishedAt)}
          </p>
        </div>
      </header>

      <div className="mt-3">
        <AnnouncementBody content={item.content} />
      </div>

      {item.attachments.some((a) => a.contentType?.startsWith("image/")) && (
        <div className="mt-3 flex flex-col gap-2">
          {item.attachments
            .filter((a) => a.contentType?.startsWith("image/"))
            .map((a) => (
              <a key={a.url} href={a.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded-lg">
                <img src={a.url} alt={a.filename} loading="lazy" className="max-h-80 w-auto rounded-lg object-cover" />
              </a>
            ))}
        </div>
      )}

      {item.attachments.some((a) => !a.contentType?.startsWith("image/")) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.attachments
            .filter((a) => !a.contentType?.startsWith("image/"))
            .map((a) => (
              <a
                key={a.url}
                href={a.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-300 hover:border-teal-500/50 hover:text-teal-200"
              >
                <ExternalLink size={12} />
                {a.filename}
              </a>
            ))}
        </div>
      )}

      {item.embeds.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {item.embeds.map((embed, i) => (
            <div
              key={i}
              className="rounded-lg border-l-4 border-teal-500/70 bg-slate-800/60 p-3"
            >
              {embed.title &&
                (embed.url ? (
                  <a href={embed.url} target="_blank" rel="noreferrer noopener" className="text-sm font-semibold text-sky-300 hover:underline">
                    {embed.title}
                  </a>
                ) : (
                  <p className="text-sm font-semibold text-white">{embed.title}</p>
                ))}
              {embed.description && (
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{embed.description}</p>
              )}
              {embed.imageUrl && (
                <img src={embed.imageUrl} alt="" loading="lazy" className="mt-2 max-h-64 rounded-md object-cover" />
              )}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

export function AnnouncementsFeed() {
  const [announcements, setAnnouncements] = useState<AnnouncementDto[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isError, setIsError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchAnnouncements = useCallback(async (force: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (force) setIsRefreshing(true);
    try {
      const res = await fetch(
        force ? "/api/announcements/sync" : "/api/announcements",
        {
          method: force ? "POST" : "GET",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AnnouncementsResponse & { syncedCount?: number };
      if (controller.signal.aborted) return;
      setAnnouncements(data.announcements ?? []);
      setLastSyncedAt(data.lastSyncedAt ?? null);
      setIsError(false);
      if (force) {
        if (data.ok) {
          setNotice(data.syncedCount === 0 ? "No new announcements." : `Synced ${data.syncedCount} announcement${data.syncedCount === 1 ? "" : "s"}.`);
        } else {
          setNotice(data.sync?.message || "Sync failed — try again later.");
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setIsError(true);
      if (force) setNotice("Could not reach the announcements service.");
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchAnnouncements(false);
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") fetchAnnouncements(false);
    }, 60_000);
    return () => {
      clearInterval(interval);
      abortRef.current?.abort();
    };
  }, [fetchAnnouncements]);

  return (
    <div className="bg-white/60 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 backdrop-blur-md rounded-2xl p-4 md:p-6">
      <div className="flex items-center gap-3 mb-2">
        <div className="p-2 rounded-lg bg-teal-500/15 text-teal-500">
          <MessageSquare size={20} />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg md:text-xl font-semibold text-slate-800 dark:text-white">
            Discord Announcements
          </h2>
          <p className="text-xs text-slate-500">
            {lastSyncedAt ? `Last synced ${relativeTime(lastSyncedAt)}` : "Syncing from #announcements..."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchAnnouncements(true)}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-800/70 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors hover:border-teal-500/60 hover:text-teal-600 dark:hover:text-teal-300 disabled:opacity-50"
        >
          <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {notice && (
        <p className="mb-3 rounded-lg bg-slate-800/60 px-3 py-2 text-xs text-slate-300">{notice}</p>
      )}

      {isLoading ? (
        <div className="flex justify-center p-8">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
        </div>
      ) : isError && announcements.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          Announcements are unavailable right now.
        </p>
      ) : announcements.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No announcements yet.</p>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {announcements.map((item) => (
            <AnnouncementCard key={item.discordMessageId} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
