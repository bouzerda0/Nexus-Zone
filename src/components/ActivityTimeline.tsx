
import { motion } from 'framer-motion';
import { CheckCircle2, XCircle, TrendingUp, AlertCircle, Clock } from 'lucide-react';

export default function ActivityTimeline({ transactions, audits, progresses }: { transactions: any[], audits: any[], progresses: any[] }) {
  // Merge all events
  const events: any[] = [];
  
  if (transactions) {
    transactions.forEach(t => {
      events.push({
        id: `tx-${t.createdAt}-${t.path}`,
        type: 'xp',
        date: new Date(t.createdAt),
        title: `Completed ${t.project || t.path?.split('/').pop()}`,
        xp: t.amount,
        icon: <TrendingUp size={16} className="text-teal-400" />
      });
    });
  }
  
  if (audits) {
    audits.forEach((a, i) => {
      if (a.grade !== null) {
        events.push({
          id: `audit-${a.createdAt}-${i}`,
          type: 'audit',
          date: new Date(a.createdAt),
          title: `Audit ${a.grade >= 1 ? 'Passed' : 'Failed'}`,
          description: a.group?.path ? `Project: ${a.group.path.split('/').pop()}` : '',
          success: a.grade >= 1,
          icon: a.grade >= 1 ? <CheckCircle2 size={16} className="text-emerald-400" /> : <XCircle size={16} className="text-red-400" />
        });
      }
    });
  }

  if (progresses) {
    progresses.forEach((p, i) => {
      events.push({
        id: `prog-${p.updatedAt}-${i}`,
        type: 'progress',
        date: new Date(p.updatedAt),
        title: p.isDone ? `Finished ${p.path?.split('/').pop()}` : `Started ${p.path?.split('/').pop()}`,
        status: p.isDone,
        icon: p.isDone ? <CheckCircle2 size={16} className="text-blue-400" /> : <Clock size={16} className="text-orange-400" />
      });
    });
  }

  // Sort descending
  events.sort((a, b) => b.date.getTime() - a.date.getTime());
  
  // Take top 20
  const recentEvents = events.slice(0, 20);

  if (recentEvents.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-slate-500">
        <AlertCircle size={32} className="mb-2 opacity-50" />
        <p className="text-sm">No recent activity found.</p>
      </div>
    );
  }

  return (
    <div className="relative border-l border-slate-200 dark:border-slate-700/50 ml-4 pl-6 py-2 space-y-6">
      {recentEvents.map((ev, idx) => (
        <motion.div
          key={ev.id}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: idx * 0.05 }}
          className="relative"
        >
          {/* Timeline Dot */}
          <div className="absolute -left-[35px] mt-1 p-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/50">
            {ev.icon}
          </div>
          
          <div className="flex flex-col">
            <span className="text-xs text-slate-400 mb-0.5">
              {ev.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-medium text-slate-800 dark:text-slate-200 capitalize">
                {ev.title.replace(/-/g, ' ')}
              </h4>
              {ev.type === 'xp' && ev.xp > 0 && (
                <span className="text-[10px] font-bold text-teal-400 bg-teal-400/10 px-1.5 py-0.5 rounded">
                  +{ev.xp >= 1000 ? (ev.xp / 1000).toFixed(1) + 'kB' : ev.xp + 'B'}
                </span>
              )}
            </div>
            {ev.description && (
              <p className="text-xs text-slate-500 mt-1 capitalize">{ev.description.replace(/-/g, ' ')}</p>
            )}
          </div>
        </motion.div>
      ))}
    </div>
  );
}
