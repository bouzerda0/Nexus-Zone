import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import SquadAuditHub from "@/components/hub/SquadAuditHub";

export default function SquadAuditHubPage() {
  return (
    <main className="max-w-7xl mx-auto px-4 md:px-6 py-8 space-y-6">
      <div>
        <Link
          to="/hub"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Hub</span>
        </Link>
      </div>
      <SquadAuditHub />
    </main>
  );
}
