import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router";
import { Ban, Info, OctagonAlert, TriangleAlert, Wrench, type LucideIcon } from "lucide-react";
import { APP_MODULES, type AppBanner, type ViewerAppStatus } from "@contracts/app-modules";
import { cn } from "@/lib/utils";

const TONES: Record<AppBanner["tone"], { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: "border-blue-500/30 bg-blue-500/10" },
  warning: { icon: TriangleAlert, className: "border-amber-500/30 bg-amber-500/10" },
  critical: { icon: OctagonAlert, className: "border-rose-500/30 bg-rose-500/10" },
};

async function fetchAppStatus(): Promise<ViewerAppStatus> {
  const response = await fetch("/api/app-status", { credentials: "include" });
  if (!response.ok) throw new Error("App status unavailable");
  return response.json();
}

function Notice({ icon: Icon, title, message }: { icon: LucideIcon; title: string; message: string }) {
  return (
    <main className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <Icon className="size-8 text-muted-foreground" aria-hidden />
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
    </main>
  );
}

/** Applies the banner, maintenance mode, module toggles and suspensions set in /admin. */
export default function AppStatusGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { data } = useQuery({
    queryKey: ["app-status"],
    queryFn: fetchAppStatus,
    refetchInterval: 60_000,
  });
  if (!data) return children;

  const module = APP_MODULES.find((item) => item.pages.test(pathname));
  const moduleOff = module !== undefined && data.disabledModules.includes(module.key);
  const banner: AppBanner | null =
    data.isAdmin && (data.maintenance.enabled || moduleOff)
      ? {
          tone: "warning",
          message: `${data.maintenance.enabled ? "Maintenance mode is on" : `${module?.label} is disabled`}. Only administrators can see this page.`,
        }
      : data.banner;

  let content = children;
  if (data.suspended) {
    content = <Notice icon={Ban} title="Account suspended" message="Contact an administrator to restore access." />;
  } else if (!data.isAdmin && data.maintenance.enabled) {
    content = (
      <Notice
        icon={Wrench}
        title="Down for maintenance"
        message={data.maintenance.message || "Nexus-Zone will be back shortly."}
      />
    );
  } else if (!data.isAdmin && moduleOff) {
    content = (
      <Notice icon={Wrench} title={`${module.label} is unavailable`} message="An administrator has temporarily disabled this section." />
    );
  }

  const tone = banner && TONES[banner.tone];
  return (
    <>
      {banner && tone && (
        <div role="status" className={cn("flex items-center justify-center gap-2 border-b px-4 py-2 text-sm", tone.className)}>
          <tone.icon className="size-4 shrink-0" aria-hidden />
          <span>{banner.message}</span>
        </div>
      )}
      {content}
    </>
  );
}
