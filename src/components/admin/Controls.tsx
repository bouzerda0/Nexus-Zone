import { useState } from "react";
import { toast } from "sonner";
import { APP_MODULES, type AppBanner, type AppStatus } from "@contracts/app-modules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/providers/trpc";
import { ConfirmDialog, FilterSelect, Panel, QueryView } from "./ui";

const TONES = [
  { value: "info", label: "Info" },
  { value: "warning", label: "Warning" },
  { value: "critical", label: "Critical" },
] as const;

function ControlsForm({ status }: { status: AppStatus }) {
  const utils = trpc.useUtils();
  const [bannerText, setBannerText] = useState(status.banner?.message ?? "");
  const [tone, setTone] = useState<AppBanner["tone"]>(status.banner?.tone ?? "info");
  const [maintenanceText, setMaintenanceText] = useState(status.maintenance.message);
  const [confirming, setConfirming] = useState(false);
  const save = trpc.admin.operations.setAppStatus.useMutation({
    onSuccess: () => {
      toast.success("Saved. Students see it within a minute or so.");
      setConfirming(false);
      return Promise.all([utils.admin.operations.appStatus.invalidate(), utils.admin.overview.alerts.invalidate()]);
    },
    onError: (error) => toast.error(error.message),
  });
  const apply = (patch: Partial<AppStatus>) => save.mutate({ ...status, ...patch });
  const { enabled } = status.maintenance;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Broadcast banner" description="Shown at the top of every student page">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            apply({ banner: { message: bannerText.trim(), tone } });
          }}
        >
          <Input aria-label="Banner message" placeholder="Message to students" maxLength={300} value={bannerText} onChange={(event) => setBannerText(event.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect label="Tone" value={tone} options={TONES} onChange={(value) => setTone(TONES.find((option) => option.value === value)?.value ?? "info")} />
            <Button size="sm" type="submit" disabled={save.isPending || !bannerText.trim()}>
              {status.banner ? "Update banner" : "Publish banner"}
            </Button>
            {status.banner && (
              <Button size="sm" type="button" variant="outline" disabled={save.isPending} onClick={() => apply({ banner: null })}>
                Remove banner
              </Button>
            )}
          </div>
        </form>
      </Panel>
      <Panel title="Maintenance mode" description={enabled ? "On: only administrators can use the app" : "Off: the app is open to students"}>
        <div className="space-y-3">
          <Input aria-label="Maintenance message" placeholder="Message to show (optional)" maxLength={300} value={maintenanceText} onChange={(event) => setMaintenanceText(event.target.value)} />
          <Button
            size="sm"
            variant={enabled ? "default" : "outline"}
            disabled={save.isPending}
            onClick={() => (enabled ? apply({ maintenance: { enabled: false, message: maintenanceText } }) : setConfirming(true))}
          >
            {enabled ? "Reopen the app" : "Turn on maintenance mode"}
          </Button>
        </div>
      </Panel>
      <Panel title="Modules" description="Switched-off modules are blocked in the UI and the API" className="lg:col-span-2">
        <ul className="divide-y">
          {APP_MODULES.map(({ key, label }) => {
            const on = !status.disabledModules.includes(key);
            return (
              <li key={key}>
                <label className="flex cursor-pointer items-center justify-between py-2.5 text-sm">
                  {label}
                  <span className="flex items-center gap-3 text-muted-foreground">
                    {on ? "On" : "Off"}
                    <Switch
                      checked={on}
                      disabled={save.isPending}
                      onCheckedChange={(next) =>
                        apply({ disabledModules: next ? status.disabledModules.filter((item) => item !== key) : [...status.disabledModules, key] })
                      }
                    />
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </Panel>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Close the app to students?"
        description="Everyone except administrators will see the maintenance page until you reopen the app."
        confirmLabel="Turn on maintenance mode"
        pending={save.isPending}
        onConfirm={() => apply({ maintenance: { enabled: true, message: maintenanceText } })}
      />
    </div>
  );
}

export function Controls() {
  const status = trpc.admin.operations.appStatus.useQuery();
  return <QueryView query={status} rows={6}>{(data) => <ControlsForm status={data} />}</QueryView>;
}
