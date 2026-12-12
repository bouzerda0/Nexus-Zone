import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Layers,
  ListChecks,
  ListTree,
  RefreshCw,
  ShieldAlert,
  Terminal,
  XCircle,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import {
  usePiscineDiscovery,
  usePiscineGithubMarkdownFile,
  usePiscineGithubSubject,
  usePiscineObjectDetail,
} from "@/hooks/usePiscine";
import { getProgramNodeRoute } from "@/lib/piscine-graphql";
import {
  GITHUB_CONFIG,
  GITHUB_SUBJECTS_WEB_URL,
} from "@/lib/piscine-github";
import {
  formatPiscineXp,
  formatShortDate,
  getPiscineTechTheme,
} from "@/components/piscine/PiscineTechBadge";
import {
  formatNodeTitle,
  formatNodeTypeLabel,
  getPiscineNodeTypeTheme,
} from "@/components/piscine/piscine-format";
import {
  PISCINE_BTN_PRIMARY,
  PISCINE_BTN_SECONDARY,
  PISCINE_SUBSURFACE,
  PiscineBreadcrumbs,
  PiscineGlassCard,
  PiscinePageShell,
  PiscineStatusIndicator,
  PiscineTypeLabel,
} from "@/components/piscine/PiscineUI";
import { SubjectMarkdownViewer } from "@/components/piscine/SubjectMarkdownViewer";
import { ExerciseTestRunner } from "@/components/piscine/ExerciseTestRunner";
import { SuiteTestRunner } from "@/components/piscine/SuiteTestRunner";
import { ResizableWorkspace } from "@/components/piscine/ResizableSplitPane";
import {
  isCheckpointNodeType,
  sliceCheckpointIntoLevels,
} from "@/components/piscine/checkpoint-levels";
import type { PiscineProgramNode } from "@/types/piscine";
import type { GithubSubjectFile } from "@/types/piscine-github";

export default function PiscineObjectDetail({
  mode,
}: {
  mode: "subject" | "exercise";
}) {
  return (
    <ErrorBoundary>
      <PiscineObjectDetailView mode={mode} />
    </ErrorBoundary>
  );
}

function formatBytesCompact(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PiscineObjectDetailView({ mode }: { mode: "subject" | "exercise" }) {
  const { slug, objectId: objectIdParam } = useParams<{
    slug: string;
    objectId: string;
  }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const numericObjectId =
    objectIdParam && /^\d+$/.test(objectIdParam) ? Number(objectIdParam) : null;
  const parentIdParam = searchParams.get("parentId");
  const numericParentId =
    parentIdParam && /^\d+$/.test(parentIdParam) ? Number(parentIdParam) : null;

  const { data: discovery } = usePiscineDiscovery();
  const {
    data: detail,
    isLoading,
    error,
  } = usePiscineObjectDetail(numericObjectId, numericParentId);

  const catalogItem = useMemo(() => {
    if (!discovery || !slug) return null;
    return discovery.catalog.find((c) => c.slug === slug) ?? null;
  }, [discovery, slug]);

  const piscineSlug = catalogItem?.slug || slug || "piscine";
  const piscineName =
    catalogItem?.name ||
    piscineSlug
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  const theme = getPiscineTechTheme(catalogItem?.techKey || piscineSlug);
  const TechIcon = theme.Icon;

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [collapsedLevels, setCollapsedLevels] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedFilePath(null);
    setCollapsedLevels({});
  }, [numericObjectId]);

  const {
    data: githubSubject,
    isLoading: githubLoading,
    error: githubError,
    refetch: refetchGithubSubject,
  } = usePiscineGithubSubject({
    objectId: detail?.object.id ?? null,
    itemName: detail?.object.name ?? null,
    itemType: detail?.object.type ?? null,
    trackKey: catalogItem?.techKey || piscineSlug,
    attrs: detail?.object.attrs ?? null,
  });

  const alternateFileQueryPath =
    selectedFilePath && selectedFilePath !== githubSubject?.activeFilePath
      ? selectedFilePath
      : null;

  const {
    data: alternateMarkdown,
    isLoading: alternateLoading,
    error: alternateError,
  } = usePiscineGithubMarkdownFile(alternateFileQueryPath);

  const primaryParent = useMemo(() => {
    if (!detail?.parents || detail.parents.length === 0) return null;
    if (numericParentId) {
      const matched = detail.parents.find(
        (p) => p.id === numericParentId && p.type !== "piscine" && p.type !== "module"
      );
      if (matched) return matched;
    }
    return (
      detail.parents.find((p) => p.type !== "piscine" && p.type !== "module") ??
      null
    );
  }, [detail, numericParentId]);

  const siblingNav = useMemo(() => {
    if (!detail?.siblings || detail.siblings.length === 0 || !numericObjectId) {
      return { prev: null, next: null };
    }
    const idx = detail.siblings.findIndex((s) => s.id === numericObjectId);
    if (idx === -1) return { prev: null, next: null };
    return {
      prev: idx > 0 ? detail.siblings[idx - 1] : null,
      next: idx < detail.siblings.length - 1 ? detail.siblings[idx + 1] : null,
    };
  }, [detail, numericObjectId]);

  const activeFilePath = alternateFileQueryPath
    ? alternateFileQueryPath
    : githubSubject?.activeFilePath ?? null;
  const activeMarkdown = alternateFileQueryPath
    ? alternateMarkdown?.content ?? null
    : githubSubject?.activeMarkdown ?? null;
  const activeHeadings = useMemo(
    () =>
      alternateFileQueryPath
        ? alternateMarkdown?.headings ?? []
        : githubSubject?.headings ?? [],
    [alternateFileQueryPath, alternateMarkdown, githubSubject]
  );

  const isCheckpointSubject = detail ? isCheckpointNodeType(detail.object.type) : false;
  const checkpointLevels = useMemo(() => {
    if (!detail || !isCheckpointSubject || detail.children.length === 0) return [];
    return sliceCheckpointIntoLevels(detail.children, detail.object.attrs);
  }, [detail, isCheckpointSubject]);

  const isCheckpointParent = Boolean(
    primaryParent && isCheckpointNodeType(primaryParent.type)
  );
  const sidebarCheckpointLevels = useMemo(() => {
    if (!detail) return [];
    if (isCheckpointSubject && detail.children.length > 0) {
      return checkpointLevels;
    }
    if (isCheckpointParent && detail.siblings.length > 0) {
      return sliceCheckpointIntoLevels(detail.siblings, primaryParent?.attrs ?? null);
    }
    return [];
  }, [detail, isCheckpointSubject, checkpointLevels, isCheckpointParent, primaryParent]);

  if (!numericObjectId) {
    return (
      <PiscinePageShell className="py-12 max-w-[820px]">
        <EmptyState
          title="Invalid Item Identifier"
          description="The requested curriculum item could not be resolved."
          icon={AlertCircle}
        >
          <Link
            to={`/piscine/${encodeURIComponent(piscineSlug)}?tab=program`}
            className={`${PISCINE_BTN_PRIMARY} mt-2 no-underline`}
          >
            <ArrowLeft size={14} />
            Back to Program
          </Link>
        </EmptyState>
      </PiscinePageShell>
    );
  }

  if (isLoading) {
    return (
      <PiscinePageShell className="space-y-5 max-w-[1360px]">
        <Skeleton className="h-5 w-72 rounded-md" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="h-80 lg:col-span-3 rounded-2xl" />
          <Skeleton className="h-[480px] lg:col-span-6 rounded-2xl" />
          <Skeleton className="h-80 lg:col-span-3 rounded-2xl" />
        </div>
      </PiscinePageShell>
    );
  }

  const errMsg = error instanceof Error ? error.message : error ? String(error) : null;
  if (errMsg || !detail) {
    return (
      <PiscinePageShell className="py-12 max-w-[820px]">
        <EmptyState
          title="Unable to Load Item"
          description={errMsg || "This curriculum item could not be retrieved."}
          icon={AlertCircle}
        >
          <div className="flex items-center gap-3 mt-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className={PISCINE_BTN_SECONDARY}
            >
              <ArrowLeft size={14} />
              Go Back
            </button>
            <Link
              to={`/piscine/${encodeURIComponent(piscineSlug)}?tab=program`}
              className={`${PISCINE_BTN_PRIMARY} no-underline`}
            >
              Return to Program
            </Link>
          </div>
        </EmptyState>
      </PiscinePageShell>
    );
  }

  const { object, metadata, children, siblings, availability, userProgress } = detail;
  const displayName = formatNodeTitle(object.name);
  const programHref = `/piscine/${encodeURIComponent(piscineSlug)}?tab=program`;
  const parentHref = primaryParent
    ? getProgramNodeRoute(piscineSlug, primaryParent)
    : programHref;

  const hasGraphqlSupplemental = Boolean(
    metadata.instructions ||
      metadata.requirements.length > 0 ||
      metadata.constraints.length > 0
  );

  const githubFiles = githubSubject?.files ?? [];
  const markdownFiles = githubSubject?.markdownFiles ?? [];
  const assetFiles = githubSubject?.assets ?? [];
  const activeFileMeta =
    githubFiles.find((f) => f.path === activeFilePath) ?? null;

  const isExercise = mode === "exercise" || object.type.toLowerCase().includes("exercise");
  const objectTypeTheme = getPiscineNodeTypeTheme(isExercise ? "exercise" : object.type);
  const ObjectTypeIcon = objectTypeTheme.Icon;
  const validatedChildrenCount = children.filter((c) => c.userStatus === "validated").length;
  const childrenPct =
    children.length > 0 ? Math.round((validatedChildrenCount / children.length) * 100) : 0;

  const hasLeftNav =
    isExercise ||
    activeHeadings.length > 1 ||
    markdownFiles.length > 1 ||
    assetFiles.length > 0 ||
    children.length > 0 ||
    siblings.length > 1;

  const githubErrMsg =
    githubError instanceof Error
      ? githubError.message
      : githubError
      ? String(githubError)
      : alternateError instanceof Error
      ? alternateError.message
      : null;

  const contextualSpecsCards = (
    <>
      {/* Specifications */}
      <PiscineGlassCard className="p-5" index={2}>
        <div className="space-y-3.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Specifications
          </h3>

          <dl className="divide-y divide-slate-200/70 dark:divide-white/[0.07] text-xs">
            {metadata.technicalSpecs.length > 0 ? (
              metadata.technicalSpecs.map((spec) => (
                <div
                  key={spec.label}
                  className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                >
                  <dt className="text-slate-500 dark:text-slate-400">{spec.label}</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 text-right tabular-nums">
                    {spec.value}
                  </dd>
                </div>
              ))
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 py-2 first:pt-0">
                  <dt className="text-slate-500 dark:text-slate-400">Type</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                    {formatNodeTypeLabel(object.type)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2 last:pb-0">
                  <dt className="text-slate-500 dark:text-slate-400">Track</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                    {piscineName}
                  </dd>
                </div>
              </>
            )}
          </dl>

          {availability && (availability.from || availability.to) && (
            <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.08] text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <Calendar size={13} aria-hidden="true" />
                <span>Availability Window</span>
              </div>
              <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                {formatShortDate(availability.from)}
                {availability.to ? ` – ${formatShortDate(availability.to)}` : ""}
              </p>
            </div>
          )}
        </div>
      </PiscineGlassCard>

      {/* Expected Files */}
      {metadata.expectedFiles.length > 0 && (
        <PiscineGlassCard className="p-5" index={3}>
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <FileCode2 size={15} className="text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Expected Files</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {metadata.expectedFiles.map((file) => (
                <code
                  key={file}
                  className="text-xs font-mono px-2.5 py-1 rounded-lg bg-white/60 dark:bg-slate-950/50 text-slate-800 dark:text-cyan-300 border border-slate-200/80 dark:border-white/10"
                >
                  {file}
                </code>
              ))}
            </div>
          </div>
        </PiscineGlassCard>
      )}

      {/* Allowed Functions */}
      {metadata.allowedFunctions.length > 0 && (
        <PiscineGlassCard className="p-5" index={4}>
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Terminal size={15} className="text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Allowed Functions</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {metadata.allowedFunctions.map((fn) => (
                <code
                  key={fn}
                  className="text-xs font-mono px-2 py-0.5 rounded-lg bg-white/60 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-white/10"
                >
                  {fn}
                </code>
              ))}
            </div>
          </div>
        </PiscineGlassCard>
      )}

      {/* Additional Attributes */}
      {metadata.extraAttributes.length > 0 && (
        <PiscineGlassCard className="p-5" index={5}>
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Additional Details
            </h3>
            <dl className="space-y-2 text-xs">
              {metadata.extraAttributes.map((attr) => (
                <div key={attr.key} className="flex items-start justify-between gap-2">
                  <dt className="font-mono text-slate-500 dark:text-slate-400">{attr.key}</dt>
                  <dd className="text-slate-800 dark:text-slate-200 text-right break-all">
                    {attr.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </PiscineGlassCard>
      )}
    </>
  );

  return (
    <PiscinePageShell className={`space-y-6 ${isExercise ? "max-w-[1680px]" : "max-w-[1440px]"}`}>
      {/* Breadcrumbs & Back Controls */}
      <PiscineBreadcrumbs
        items={[
          { label: "Piscine", to: "/piscine" },
          { label: piscineName, to: programHref },
          { label: "Program", to: programHref },
          ...(primaryParent
            ? [
                {
                  label: formatNodeTitle(primaryParent.name),
                  to: parentHref,
                  capitalize: true,
                },
              ]
            : []),
          { label: displayName, capitalize: true },
        ]}
        actions={
          <>
            {primaryParent && (
              <Link to={parentHref} className={`${PISCINE_BTN_SECONDARY} no-underline`}>
                <ArrowLeft size={13} aria-hidden="true" />
                <span className="capitalize truncate max-w-[140px]">
                  {formatNodeTitle(primaryParent.name)}
                </span>
              </Link>
            )}
            <Link to={programHref} className={`${PISCINE_BTN_SECONDARY} no-underline`}>
              <BookOpen size={13} aria-hidden="true" />
              <span>Program</span>
            </Link>
          </>
        }
      />

      {/* Compact Subject / Exercise / Checkpoint / Raid Header */}
      <PiscineGlassCard className={`p-5 sm:p-6 ${objectTypeTheme.cardAccentClass}`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${
                objectTypeTheme.kind === "module"
                  ? theme.surfaceTintClass
                  : objectTypeTheme.iconBoxClass
              }`}
            >
              {objectTypeTheme.kind === "module" ? (
                <TechIcon size={24} className={theme.textClass} />
              ) : (
                <ObjectTypeIcon size={22} aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className={`font-medium ${theme.textClass}`}>{piscineName}</span>
                <span aria-hidden="true">·</span>
                <PiscineTypeLabel type={isExercise ? "exercise" : object.type} />
                <PiscineStatusIndicator
                  status={userProgress.status}
                  grade={userProgress.bestGrade}
                  attempts={userProgress.attemptsCount}
                />
              </div>

              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white capitalize mt-1">
                {displayName}
              </h1>

              {metadata.description && (
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
                  {metadata.description}
                </p>
              )}
            </div>
          </div>

          <div
            className={`grid grid-cols-2 ${
              isCheckpointSubject && checkpointLevels.length > 0
                ? "sm:grid-cols-5"
                : "sm:grid-cols-4"
            } divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/[0.08] ${PISCINE_SUBSURFACE} shrink-0`}
          >
            <DetailMetric
              label="Best Grade"
              value={
                userProgress.bestGrade !== null
                  ? `${Math.round(userProgress.bestGrade * 100)}%`
                  : "—"
              }
            />
            <DetailMetric
              label="XP Earned"
              value={userProgress.xpEarned > 0 ? formatPiscineXp(userProgress.xpEarned) : "0 B"}
            />
            <DetailMetric label="Attempts" value={String(userProgress.attemptsCount)} />
            {isCheckpointSubject && checkpointLevels.length > 0 && (
              <DetailMetric
                label="Levels"
                value={String(checkpointLevels.length)}
              />
            )}
            <DetailMetric
              label={children.length > 0 ? "Exercises" : "Last Active"}
              value={
                children.length > 0
                  ? String(children.length)
                  : userProgress.lastActivity
                  ? formatShortDate(userProgress.lastActivity)
                  : "—"
              }
              className={
                isCheckpointSubject && checkpointLevels.length > 0
                  ? "col-span-2 sm:col-span-1"
                  : ""
              }
            />
          </div>
        </div>
      </PiscineGlassCard>

      {/* Main 3-Region Resizable Workspace */}
      <ResizableWorkspace
        storageKey={
          isExercise
            ? "nexus_piscine_workspace_split:exercise"
            : "nexus_piscine_workspace_split:subject"
        }
        defaultLeftPct={isExercise ? 19 : 22}
        defaultRightPct={isExercise ? 43 : 24}
        minLeftPct={14}
        maxLeftPct={34}
        minCenterPct={24}
        minRightPct={isExercise ? 26 : 20}
        maxRightPct={isExercise ? 68 : 40}
        minPanelHeightPx={360}
        maxPanelHeightPx={1100}
        resizableRightHeightOnMobile={isExercise}
        defaultRightHeightClass={
          isExercise ? "lg:h-[clamp(500px,calc(100vh-19rem),760px)]" : ""
        }
        leftPanel={
          hasLeftNav ? (
            <aside aria-label="Subject navigation" className="space-y-4">
            {/* Table of Contents */}
            {activeHeadings.length > 1 && (
              <PiscineGlassCard className="p-4" index={1}>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
                  <ListTree size={14} className="text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
                  <span>On This Page</span>
                </div>
                <nav aria-label="Table of contents" className="space-y-0.5 max-h-[260px] overflow-y-auto pr-1">
                  {activeHeadings.map((h) => {
                    const indent =
                      h.level <= 1
                        ? "pl-2 font-medium"
                        : h.level === 2
                        ? "pl-3"
                        : "pl-5 text-slate-500 dark:text-slate-400";
                    return (
                      <a
                        key={h.id}
                        href={`#${h.id}`}
                        onClick={(e) => {
                          const target = document.getElementById(h.id);
                          if (target) {
                            e.preventDefault();
                            target.scrollIntoView({ behavior: "smooth", block: "start" });
                          }
                        }}
                        className={`block py-1 pr-2 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 hover:bg-slate-100/70 dark:hover:bg-white/[0.05] transition-colors truncate no-underline ${indent}`}
                      >
                        {h.text}
                      </a>
                    );
                  })}
                </nav>
              </PiscineGlassCard>
            )}

            {/* Subject Directory Files (README, additional docs, assets) */}
            {(markdownFiles.length > 1 || assetFiles.length > 0) && (
              <PiscineGlassCard className="p-4" index={2}>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
                  <FolderOpen size={14} className="text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
                  <span>Subject Files</span>
                </div>

                {markdownFiles.length > 0 && (
                  <div className="space-y-1">
                    {markdownFiles.map((file) => {
                      const isActive = file.path === activeFilePath;
                      return (
                        <button
                          key={file.path}
                          type="button"
                          onClick={() => setSelectedFilePath(file.path)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                            isActive
                              ? "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 font-semibold border border-cyan-500/25"
                              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-white/[0.06] border border-transparent"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <FileText size={13} className="shrink-0 opacity-75" aria-hidden="true" />
                            <span className="truncate font-mono text-[11px]">{file.relativePath}</span>
                          </span>
                          {file.isAudit && (
                            <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                              Audit
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {assetFiles.length > 0 && (
                  <div className={markdownFiles.length > 0 ? "mt-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.08] space-y-1" : "space-y-1"}>
                    {assetFiles.slice(0, 12).map((asset) => (
                      <a
                        key={asset.path}
                        href={asset.rawUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 hover:bg-slate-100/70 dark:hover:bg-white/[0.06] transition-colors no-underline"
                      >
                        <span className="truncate font-mono text-[11px]">{asset.relativePath}</span>
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {formatBytesCompact(asset.size)}
                          <Download size={11} aria-hidden="true" />
                        </span>
                      </a>
                    ))}
                  </div>
                )}
              </PiscineGlassCard>
            )}

            {/* Quick Exercises List (for Quest/Subject children OR Exercise siblings) */}
            {(children.length > 0 || siblings.length > 1) && (
              <PiscineGlassCard className="p-4" index={3}>
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    {children.length > 0
                      ? `Subject Exercises (${children.length})`
                      : `In This Subject (${siblings.length})`}
                  </h3>

                  {sidebarCheckpointLevels.length > 0 ? (
                    <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                      {sidebarCheckpointLevels.map((lvl) => (
                        <div key={lvl.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                              <span>{lvl.label}</span>
                              {lvl.difficulty !== null && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.07] font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  Diff {lvl.difficulty}
                                </span>
                              )}
                            </span>
                            <span className="inline-flex items-center gap-1 tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                              <span>
                                {lvl.validatedCount}/{lvl.totalCount}
                              </span>
                              {lvl.status === "completed" && (
                                <CheckCircle2 size={11} className="text-emerald-500" aria-hidden="true" />
                              )}
                            </span>
                          </div>
                          <div className="space-y-1">
                            {lvl.exercises.map((item, idx) => {
                              const isCurrent = item.id === object.id;
                              const navParentId =
                                children.length > 0 ? object.id : primaryParent?.id ?? null;
                              const statusDotClass =
                                item.userStatus === "validated"
                                  ? "bg-emerald-500"
                                  : item.userStatus === "failed"
                                  ? "bg-rose-500"
                                  : item.userStatus === "in_progress"
                                  ? "bg-amber-500"
                                  : "bg-slate-400/50 dark:bg-slate-600";
                              return (
                                <Link
                                  key={item.key}
                                  to={getProgramNodeRoute(piscineSlug, item, navParentId)}
                                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-all no-underline ${
                                    isCurrent
                                      ? "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 font-semibold border border-cyan-500/30 shadow-xs"
                                      : "bg-white/40 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-white/[0.07] border border-slate-200/60 dark:border-white/[0.06] hover:border-cyan-500/25"
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2 min-w-0">
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`}
                                      aria-hidden="true"
                                    />
                                    <span className="truncate capitalize tabular-nums">
                                      {String(lvl.orderOffset + idx + 1).padStart(2, "0")}.{" "}
                                      {formatNodeTitle(item.name)}
                                    </span>
                                  </span>
                                  <ArrowRight size={12} className="shrink-0 opacity-60" aria-hidden="true" />
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
                      {(children.length > 0 ? children : siblings).map((item, idx) => {
                        const isCurrent = item.id === object.id;
                        const navParentId = children.length > 0 ? object.id : primaryParent?.id ?? null;
                        const statusDotClass =
                          item.userStatus === "validated"
                            ? "bg-emerald-500"
                            : item.userStatus === "failed"
                            ? "bg-rose-500"
                            : item.userStatus === "in_progress"
                            ? "bg-amber-500"
                            : "bg-slate-400/50 dark:bg-slate-600";
                        return (
                          <Link
                            key={item.key}
                            to={getProgramNodeRoute(piscineSlug, item, navParentId)}
                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-all no-underline ${
                              isCurrent
                                ? "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 font-semibold border border-cyan-500/30 shadow-xs"
                                : "bg-white/40 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-white/[0.07] border border-slate-200/60 dark:border-white/[0.06] hover:border-cyan-500/25"
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`}
                                aria-hidden="true"
                              />
                              <span className="truncate capitalize tabular-nums">
                                {String(idx + 1).padStart(2, "0")}. {formatNodeTitle(item.name)}
                              </span>
                            </span>
                            <ArrowRight size={12} className="shrink-0 opacity-60" aria-hidden="true" />
                          </Link>
                        );
                      })}
                    </div>
                  )}

                  {siblings.length > 1 && (siblingNav.prev || siblingNav.next) && (
                    <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-slate-200/70 dark:border-white/[0.08]">
                      {siblingNav.prev ? (
                        <Link
                          to={getProgramNodeRoute(
                            piscineSlug,
                            siblingNav.prev,
                            primaryParent?.id ?? null
                          )}
                          className={`${PISCINE_BTN_SECONDARY} py-1.5 no-underline`}
                        >
                          <ArrowLeft size={12} aria-hidden="true" />
                          <span>Previous</span>
                        </Link>
                      ) : (
                        <span />
                      )}
                      {siblingNav.next && (
                        <Link
                          to={getProgramNodeRoute(
                            piscineSlug,
                            siblingNav.next,
                            primaryParent?.id ?? null
                          )}
                          className={`${PISCINE_BTN_SECONDARY} py-1.5 no-underline`}
                        >
                          <span>Next</span>
                          <ArrowRight size={12} aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              </PiscineGlassCard>
            )}
            {isExercise && contextualSpecsCards}
          </aside>
          ) : undefined
        }
        centerPanel={
          <main className="space-y-6 min-w-0">
          {/* Official Subject Documentation (omitted if Checkpoint has no GitHub README so Levels appear immediately) */}
          {!(
            isCheckpointSubject &&
            checkpointLevels.length > 0 &&
            !githubLoading &&
            !alternateLoading &&
            !githubErrMsg &&
            !activeMarkdown &&
            !hasGraphqlSupplemental &&
            githubSubject &&
            !githubSubject.match.matched
          ) && (
          <PiscineGlassCard className="p-5 sm:p-7" index={1}>
            {/* Subtle Document Bar */}
            <div className="flex items-center justify-between gap-3 flex-wrap pb-4 mb-5 border-b border-slate-200/70 dark:border-white/[0.08]">
              <div className="flex items-center gap-2 min-w-0">
                <BookOpen size={15} className="text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                  {activeFileMeta?.relativePath ||
                    (mode === "exercise" ? "Exercise Instructions" : "Subject Documentation")}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {githubSubject?.match.matched && (
                  <a
                    href={activeFileMeta?.githubUrl || githubSubject.githubDirectoryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors no-underline"
                  >
                    <span>Source</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
                {metadata.subjectUrl && (
                  <a
                    href={metadata.subjectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${PISCINE_BTN_SECONDARY} py-1.5 px-2.5 no-underline`}
                  >
                    <span>Zone 01 Link</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>

            {/* Loading State */}
            {(githubLoading || alternateLoading) && (
              <div className="space-y-3 py-2" aria-label="Loading subject content">
                <Skeleton className="h-7 w-2/5 rounded-md" />
                <Skeleton className="h-4 w-full rounded-md" />
                <Skeleton className="h-4 w-11/12 rounded-md" />
                <Skeleton className="h-4 w-4/5 rounded-md" />
                <Skeleton className="h-28 w-full rounded-xl mt-4" />
                <Skeleton className="h-4 w-3/4 rounded-md" />
              </div>
            )}

            {/* GitHub Fetch Error (Rate limit / network) */}
            {!githubLoading && !alternateLoading && githubErrMsg && (
              <div className="py-4 space-y-4">
                <div className="flex items-start gap-3">
                  <AlertCircle size={18} className="text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Unable to Retrieve Subject Content
                    </p>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                      {githubErrMsg}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void refetchGithubSubject()}
                    className={PISCINE_BTN_SECONDARY}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                  <a
                    href={GITHUB_SUBJECTS_WEB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${PISCINE_BTN_SECONDARY} no-underline`}
                  >
                    <span>Browse Official Subjects</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}

            {/* Active Markdown Content */}
            {!githubLoading && !alternateLoading && !githubErrMsg && activeMarkdown && (
              <SubjectMarkdownViewer
                markdown={activeMarkdown}
                activeFilePath={activeFilePath}
                subjectDir={githubSubject?.subjectDir ?? null}
                branch={githubSubject?.branch ?? GITHUB_CONFIG.branch}
                onSelectRepoMarkdown={(repoPath) => setSelectedFilePath(repoPath)}
              />
            )}

            {/* Matched Directory Without README.md / Markdown */}
            {!githubLoading &&
              !alternateLoading &&
              !githubErrMsg &&
              githubSubject?.match.matched &&
              !activeMarkdown && (
                <div className="space-y-4 py-2">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No <code className="font-mono text-xs">README.md</code> was found inside{" "}
                    <code className="font-mono text-xs">{githubSubject.subjectDir}</code>.
                    {assetFiles.length > 0
                      ? " Available directory resources are listed below."
                      : ""}
                  </p>
                  {assetFiles.length > 0 && (
                    <div className="divide-y divide-slate-200/70 dark:divide-white/[0.08] rounded-xl border border-slate-200/80 dark:border-white/10">
                      {assetFiles.map((file) => (
                        <AssetDownloadRow key={file.path} file={file} />
                      ))}
                    </div>
                  )}
                </div>
              )}

            {/* Unmatched Subject State */}
            {!githubLoading &&
              !alternateLoading &&
              !githubErrMsg &&
              githubSubject &&
              !githubSubject.match.matched && (
                <div className="py-4 space-y-4">
                  <div className="space-y-1.5">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      Subject content unavailable
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      No matching documentation folder was found in the official subjects
                      repository for{" "}
                      <span className="font-medium text-slate-900 dark:text-slate-200">
                        {object.name}
                      </span>
                      .
                      {children.length > 0
                        ? " Select any exercise below to read its official subject instructions."
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <a
                      href={GITHUB_SUBJECTS_WEB_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${PISCINE_BTN_SECONDARY} no-underline`}
                    >
                      <span>Open Official Subjects Directory</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              )}

            {/* Supplemental GraphQL Metadata (Requirements / Constraints / Instructions if present) */}
            {hasGraphqlSupplemental && (
              <div className="mt-6 pt-5 border-t border-slate-200/70 dark:border-white/[0.08] space-y-4">
                {metadata.instructions && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Platform Notes
                    </p>
                    <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {metadata.instructions}
                    </div>
                  </div>
                )}

                {metadata.requirements.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <ListChecks size={14} className="text-emerald-500" aria-hidden="true" />
                      <span>Requirements</span>
                    </div>
                    <ul className="space-y-1.5 pl-1">
                      {metadata.requirements.map((req, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300"
                        >
                          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          <span>{req}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {metadata.constraints.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <ShieldAlert size={14} className="text-amber-500" aria-hidden="true" />
                      <span>Constraints</span>
                    </div>
                    <ul className="space-y-1.5 pl-1">
                      {metadata.constraints.map((c, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300"
                        >
                          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </PiscineGlassCard>
          )}

          {/* Java Checkpoint / Quest Suite Test Runner */}
          {!isExercise &&
            children.length > 0 &&
            (() => {
              const tk = (catalogItem?.techKey || piscineSlug || "").toLowerCase();
              const isJavaTrack =
                (tk.includes("java") && !tk.includes("javascript")) ||
                children.some((c) => {
                  const files = Array.isArray(c.attrs?.expectedFiles)
                    ? c.attrs.expectedFiles
                    : [];
                  return files.some(
                    (f: unknown) => typeof f === "string" && f.endsWith(".java")
                  );
                });
              if (!isJavaTrack) return null;
              return (
                <SuiteTestRunner
                  scope={isCheckpointSubject ? "checkpoint" : "quest"}
                  suiteName={object.name}
                  trackKey={catalogItem?.techKey || piscineSlug}
                  piscineSlug={piscineSlug}
                  parentObjectId={object.id}
                  childrenNodes={children}
                />
              );
            })()}

          {/* Child Exercises / Checkpoint Levels */}
          {children.length > 0 && (
            <PiscineGlassCard className="overflow-hidden" index={2}>
              <div className="px-5 py-4 border-b border-slate-200/70 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                      isCheckpointSubject && checkpointLevels.length > 0
                        ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : "border-cyan-500/25 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400"
                    }`}
                  >
                    {isCheckpointSubject && checkpointLevels.length > 0 ? (
                      <Layers size={15} aria-hidden="true" />
                    ) : (
                      <Terminal size={15} aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      {isCheckpointSubject && checkpointLevels.length > 0
                        ? `Checkpoint Levels (${checkpointLevels.length})`
                        : `Exercises (${children.length})`}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isCheckpointSubject && checkpointLevels.length > 0
                        ? `${children.length} exercises sliced across ${checkpointLevels.length} progressive ${
                            checkpointLevels.length === 1 ? "level" : "levels"
                          }`
                        : "Select any exercise card to open instructions and run tests"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  {isCheckpointSubject && checkpointLevels.length > 1 && (
                    <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => setCollapsedLevels({})}
                        className="px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Expand all
                      </button>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        /
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const allCollapsed: Record<string, boolean> = {};
                          checkpointLevels.forEach((lvl) => {
                            allCollapsed[lvl.key] = true;
                          });
                          setCollapsedLevels(allCollapsed);
                        }}
                        className="px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Collapse all
                      </button>
                    </div>
                  )}

                  {validatedChildrenCount > 0 && (
                    <div className="flex items-center gap-2.5">
                      <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 tabular-nums">
                        {validatedChildrenCount} / {children.length} Validated
                      </span>
                      <div className="hidden sm:block w-20 h-1.5 rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${childrenPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {isCheckpointSubject && checkpointLevels.length > 0 ? (
                <div className="p-4 space-y-3" data-testid="checkpoint-levels-list">
                  {checkpointLevels.map((lvl) => {
                    const isLevelCollapsed = Boolean(collapsedLevels[lvl.key]);
                    const levelFrameStyle =
                      lvl.status === "completed"
                        ? "border-emerald-500/35 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.05]"
                        : lvl.status === "in_progress"
                        ? "border-amber-500/30 bg-amber-500/[0.03] dark:bg-amber-500/[0.04]"
                        : "border-slate-200/80 dark:border-white/[0.08] bg-white/45 dark:bg-slate-950/30";
                    return (
                      <section
                        key={lvl.key}
                        aria-label={lvl.label}
                        className={`rounded-2xl border overflow-hidden transition-colors ${levelFrameStyle}`}
                      >
                        <button
                          type="button"
                          aria-expanded={!isLevelCollapsed}
                          onClick={() =>
                            setCollapsedLevels((prev) => ({
                              ...prev,
                              [lvl.key]: !prev[lvl.key],
                            }))
                          }
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-slate-400 dark:text-slate-500 shrink-0">
                              {isLevelCollapsed ? (
                                <ChevronRight size={15} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={15} aria-hidden="true" />
                              )}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight">
                              {lvl.label}
                            </span>
                            {lvl.difficulty !== null && (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-medium bg-slate-200/75 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 border border-slate-300/60 dark:border-white/[0.08] tabular-nums">
                                Diff {lvl.difficulty}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                              {lvl.validatedCount}/{lvl.totalCount}
                            </span>
                            {lvl.status === "completed" ? (
                              <CheckCircle2
                                size={15}
                                className="text-emerald-500"
                                aria-label="Level completed"
                              />
                            ) : lvl.status === "in_progress" ? (
                              <CircleDot
                                size={15}
                                className="text-amber-500"
                                aria-label="Level in progress"
                              />
                            ) : (
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        </button>

                        {!isLevelCollapsed && (
                          <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200/60 dark:border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                            {lvl.exercises.map((child, idx) => (
                              <ChildExerciseBubble
                                key={child.key}
                                node={child}
                                order={lvl.orderOffset + idx + 1}
                                slug={piscineSlug}
                                parentId={object.id}
                              />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {children.map((child, idx) => (
                    <ChildExerciseBubble
                      key={child.key}
                      node={child}
                      order={idx + 1}
                      slug={piscineSlug}
                      parentId={object.id}
                    />
                  ))}
                </div>
              )}
            </PiscineGlassCard>
          )}

          {/* User Attempt History */}
          {userProgress.history.length > 0 && (
            <PiscineGlassCard className="overflow-hidden" index={3}>
              <div className="px-5 py-4 border-b border-slate-200/70 dark:border-white/[0.08]">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Submission History ({userProgress.history.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.07]">
                {userProgress.history.slice(0, 12).map((h) => (
                  <div
                    key={`${h.source}-${h.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs sm:text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-medium text-slate-800 dark:text-slate-100 tabular-nums">
                        {h.grade !== null
                          ? `Grade ${Math.round(h.grade * 100)}%`
                          : h.isDone
                          ? "Completed"
                          : "Attempted"}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 capitalize">
                        {h.source}
                      </span>
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatShortDate(h.updatedAt || h.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </PiscineGlassCard>
          )}
        </main>
        }
        rightPanel={
          isExercise ? (
            <aside
              aria-label="Code and automated tests"
              className="flex-1 min-h-0 flex flex-col"
            >
              <ExerciseTestRunner
                exerciseName={object.name}
                trackKey={catalogItem?.techKey || piscineSlug}
                expectedFiles={metadata.expectedFiles}
                allowedFunctions={metadata.allowedFunctions}
                objectId={object.id}
              />
            </aside>
          ) : (
            <aside aria-label="Contextual specifications" className="space-y-5">
              {contextualSpecsCards}
            </aside>
          )
        }
      />
    </PiscinePageShell>
  );
}

function AssetDownloadRow({ file }: { file: GithubSubjectFile }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
      <div className="min-w-0">
        <p className="font-mono text-slate-800 dark:text-slate-200 truncate">{file.relativePath}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
          {file.kind}
          {file.size ? ` · ${formatBytesCompact(file.size)}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <a
          href={file.rawUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/60 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-cyan-600 dark:text-cyan-400 hover:bg-white dark:hover:bg-white/10 transition-colors no-underline"
        >
          <Download size={12} aria-hidden="true" />
          <span>Open</span>
        </a>
      </div>
    </div>
  );
}

function DetailMetric({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`px-3.5 py-2.5 min-w-[96px] ${className}`}>
      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
        {label}
      </p>
      <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums truncate">
        {value}
      </p>
    </div>
  );
}

function ChildExerciseBubble({
  node,
  order,
  slug,
  parentId,
}: {
  node: PiscineProgramNode;
  order: number;
  slug: string;
  parentId: number;
}) {
  const targetHref = getProgramNodeRoute(slug, node, parentId);
  const typeTheme = getPiscineNodeTypeTheme(node.type);

  const statusBubbleStyle =
    node.userStatus === "validated"
      ? "bg-emerald-500/[0.07] dark:bg-emerald-500/[0.08] border-emerald-500/30 hover:border-emerald-400/55"
      : node.userStatus === "failed"
      ? "bg-rose-500/[0.06] dark:bg-rose-500/[0.08] border-rose-500/30 hover:border-rose-400/55"
      : node.userStatus === "in_progress"
      ? "bg-amber-500/[0.06] dark:bg-amber-500/[0.08] border-amber-500/30 hover:border-amber-400/55"
      : "bg-white/65 dark:bg-slate-950/40 border-slate-200/80 dark:border-white/[0.09] hover:border-cyan-400/45 dark:hover:border-cyan-400/35";

  return (
    <Link
      to={targetHref}
      className={`group flex flex-col justify-between gap-2 p-3 rounded-xl border backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] dark:hover:shadow-[0_8px_22px_rgba(0,0,0,0.32)] no-underline ${statusBubbleStyle}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-6 h-6 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 tabular-nums border ${
              node.userStatus === "validated"
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-300"
                : node.userStatus === "failed"
                ? "bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-300"
                : node.userStatus === "in_progress"
                ? "bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-300"
                : "bg-slate-100/90 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300"
            }`}
          >
            {String(order).padStart(2, "0")}
          </span>

          <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 group-hover:text-cyan-600 dark:group-hover:text-cyan-300 transition-colors capitalize truncate">
            {formatNodeTitle(node.name)}
          </h3>
        </div>

        <span className="shrink-0">
          {node.userStatus === "validated" ? (
            <CheckCircle2 size={14} className="text-emerald-500" aria-label="Validated" />
          ) : node.userStatus === "failed" ? (
            <XCircle size={14} className="text-rose-500" aria-label="Needs retry" />
          ) : node.userStatus === "in_progress" ? (
            <CircleDot size={14} className="text-amber-500" aria-label="In progress" />
          ) : (
            <ArrowUpRight
              size={13}
              className="text-slate-400 dark:text-slate-500 group-hover:text-cyan-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
              aria-hidden="true"
            />
          )}
        </span>
      </div>

      {node.description && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 leading-snug">
          {node.description}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 dark:border-white/[0.07] text-[11px]">
        <span className="text-slate-500 dark:text-slate-400 tabular-nums truncate">
          {node.userStatus === "validated" && node.userGrade !== null && node.userGrade !== undefined
            ? `Validated · ${Math.round(node.userGrade * 100)}%`
            : node.userStatus === "failed"
            ? "Needs Retry"
            : node.userStatus === "in_progress"
            ? "In progress"
            : typeTheme.label}
        </span>

        <div className="flex items-center gap-1.5 ml-auto tabular-nums shrink-0">
          {node.xpAmount !== null && node.xpAmount > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/70 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08] text-slate-600 dark:text-slate-300">
              +{formatPiscineXp(node.xpAmount)}
            </span>
          )}
          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
            <span>Open</span>
            <ArrowUpRight size={11} aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  );
}
