import { toast } from "sonner";
import { trpc } from "@/providers/trpc";

export function useDiscordSync() {
  const utils = trpc.useUtils();
  return trpc.admin.announcements.sync.useMutation({
    onSuccess: (result) => {
      if (result.ok) toast.success(`Synced: ${result.inserted} new, ${result.updated} edited`);
      else toast.error(result.message ?? "Discord sync failed");
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => Promise.all([utils.admin.announcements.invalidate(), utils.admin.overview.alerts.invalidate()]),
  });
}
