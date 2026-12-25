import { cn } from "@/lib/utils";

function SkeletonBar({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-md bg-slate-200/80 dark:bg-white/[0.06] animate-pulse motion-reduce:animate-none",
        className
      )}
    />
  );
}

export function ProjectsSummarySkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden border border-slate-200/80 dark:border-white/[0.07] bg-slate-200/80 dark:bg-white/[0.07]"
    >
      {Array.from({ length: 4 }).map((_, idx) => (
        <div
          key={idx}
          className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3 space-y-2"
        >
          <SkeletonBar className="h-3 w-24" />
          <SkeletonBar className="h-6 w-12" />
        </div>
      ))}
    </div>
  );
}

export function ProjectsListSkeleton({ count = 9 }: { count?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
    >
      <span className="sr-only">Loading projects...</span>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className="rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-white/80 dark:bg-white/[0.03] p-4 flex flex-col justify-between gap-4 min-h-[168px]"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <SkeletonBar className="h-5 w-3/5 rounded-lg" />
              <SkeletonBar className="h-4 w-4 rounded-md shrink-0" />
            </div>

            <div className="flex items-center gap-2">
              <SkeletonBar className="h-4 w-20 rounded-full" />
              <SkeletonBar className="h-3.5 w-28" />
            </div>

            <div className="space-y-1.5 pt-0.5">
              <SkeletonBar className="h-3 w-full" />
              <SkeletonBar className="h-3 w-4/5" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.06]">
            <SkeletonBar className="h-4 w-24 rounded-md" />
            <SkeletonBar className="h-4 w-16 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SubjectCardSkeletonInner() {
  return (
    <div
      aria-hidden="true"
      className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] border-t-2 border-t-red-500/50 bg-white/90 dark:bg-[#0B1120]/90 overflow-hidden"
    >
      {/* Minimal header bar skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 md:px-8 py-4 border-b border-slate-200/70 dark:border-white/[0.06]">
        <div className="flex items-center gap-2.5">
          <SkeletonBar className="h-5 w-44 rounded-lg" />
          <SkeletonBar className="h-5 w-16 rounded-full" />
        </div>
        <SkeletonBar className="h-8 w-28 rounded-xl" />
      </div>

      {/* Subject content skeleton */}
      <div className="p-5 md:p-8 space-y-6">
        {/* H1 heading + hairline divider */}
        <div className="space-y-3 pb-3 border-b border-slate-200/70 dark:border-white/[0.07]">
          <SkeletonBar className="h-7 w-2/5 rounded-lg" />
        </div>

        {/* Staggered prose lines */}
        <div className="space-y-2.5">
          <SkeletonBar className="h-4 w-full" />
          <SkeletonBar className="h-4 w-11/12" />
          <SkeletonBar className="h-4 w-4/5" />
          <SkeletonBar className="h-4 w-2/3" />
        </div>

        {/* H2 heading with subtle left crimson accent */}
        <div className="pl-3 border-l-2 border-red-500/40 pt-1">
          <SkeletonBar className="h-5 w-48 rounded-md" />
        </div>

        {/* Code field skeleton card */}
        <div className="rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-900 dark:bg-[#0d1016] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.08] bg-white/[0.03]">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-red-500/50 animate-pulse motion-reduce:animate-none" />
              <SkeletonBar className="h-3 w-14 bg-white/[0.08] dark:bg-white/[0.08]" />
            </div>
            <SkeletonBar className="h-5 w-14 rounded-md bg-white/[0.08] dark:bg-white/[0.08]" />
          </div>
          <div className="p-4 space-y-2.5">
            <SkeletonBar className="h-3.5 w-3/4 bg-white/[0.07] dark:bg-white/[0.07]" />
            <SkeletonBar className="h-3.5 w-1/2 bg-white/[0.07] dark:bg-white/[0.07]" />
            <SkeletonBar className="h-3.5 w-5/6 bg-white/[0.07] dark:bg-white/[0.07]" />
            <SkeletonBar className="h-3.5 w-2/5 bg-white/[0.07] dark:bg-white/[0.07]" />
          </div>
        </div>

        {/* Notice box skeleton */}
        <div className="border-l-4 border-red-500/40 bg-red-500/[0.04] rounded-r-lg px-4 py-3 space-y-2">
          <SkeletonBar className="h-3.5 w-3/4 bg-red-500/15 dark:bg-red-500/15" />
          <SkeletonBar className="h-3.5 w-1/2 bg-red-500/10 dark:bg-red-500/10" />
        </div>
      </div>
    </div>
  );
}

export function ProjectSubjectSkeleton({ embedded = false }: { embedded?: boolean }) {
  if (embedded) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading subject...</span>
        <SubjectCardSkeletonInner />
      </div>
    );
  }

  return (
    <main
      role="status"
      aria-busy="true"
      className="max-w-5xl mx-auto px-4 md:px-6 py-8 space-y-6"
    >
      <span className="sr-only">Loading subject...</span>

      {/* Top breadcrumb/actions bar skeleton */}
      <div
        aria-hidden="true"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <SkeletonBar className="h-4 w-28" />
        <div className="flex items-center gap-2">
          <SkeletonBar className="h-8 w-28 rounded-xl" />
          <SkeletonBar className="h-8 w-24 rounded-xl" />
        </div>
      </div>

      {/* Title & metadata line skeleton */}
      <div aria-hidden="true" className="space-y-2.5">
        <SkeletonBar className="h-8 w-64 rounded-lg" />
        <div className="flex flex-wrap items-center gap-2">
          <SkeletonBar className="h-3.5 w-20" />
          <SkeletonBar className="h-3.5 w-28" />
          <SkeletonBar className="h-3.5 w-36" />
        </div>
      </div>

      {/* Tabs skeleton */}
      <div
        aria-hidden="true"
        className="inline-flex items-center gap-1.5 p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.04]"
      >
        <SkeletonBar className="h-8 w-24 rounded-lg" />
        <SkeletonBar className="h-8 w-24 rounded-lg" />
      </div>

      <SubjectCardSkeletonInner />
    </main>
  );
}
