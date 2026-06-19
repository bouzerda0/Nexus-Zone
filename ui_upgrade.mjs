import fs from 'fs';

let content = fs.readFileSync('src/pages/Admin.tsx', 'utf8');

const variantsBlock = `
// ─── Animations ───────────────────────────────────────────────────
const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } }
};

const itemVariants = {
  hidden: { opacity: 0, y: 15 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 300, damping: 24 } }
};
`;

// Inject variants after the Glass Card section title
if (!content.includes('const containerVariants')) {
  content = content.replace('// ─── UI: Glass Card ───────────────────────────────────────────────', variantsBlock + '\n// ─── UI: Glass Card ───────────────────────────────────────────────');
}

// 1. Upgrade GlassCard
const glassCardOld = `const GlassCard = ({ children, className = "", ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={\`bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-2xl p-5 shadow-sm dark:shadow-xl \${className}\`}
    {...props}
  >
    {children}
  </div>
);`;

const glassCardNew = `const GlassCard = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & import("framer-motion").HTMLMotionProps<"div">>(
  ({ children, className = "", ...props }, ref) => (
    <motion.div
      ref={ref}
      variants={itemVariants}
      className={\`bg-white/40 dark:bg-slate-900/50 backdrop-blur-2xl border border-white/70 dark:border-slate-700/60 rounded-[1.5rem] p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.1)] relative overflow-hidden group \${className}\`}
      {...props}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/40 to-transparent dark:from-white/5 dark:to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none" />
      <div className="relative z-10">{children}</div>
    </motion.div>
  )
);
GlassCard.displayName = "GlassCard";`;

content = content.replace(glassCardOld, glassCardNew);

// 2. Upgrade Skel & TableSkeleton
const skelOld = `const Skel = ({ className = "" }: { className?: string }) => (
  <div className={\`animate-pulse bg-slate-200/60 dark:bg-slate-700/40 rounded-lg \${className}\`} />
);`;

const skelNew = `const Skel = ({ className = "" }: { className?: string }) => (
  <div className={\`relative overflow-hidden bg-slate-200/50 dark:bg-slate-800/40 rounded-xl \${className}\`}>
    <motion.div 
      animate={{ x: ["-100%", "200%"] }}
      transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
      className="absolute inset-0 bg-gradient-to-r from-transparent via-white/50 dark:via-white/10 to-transparent skew-x-12" 
    />
  </div>
);`;
content = content.replace(skelOld, skelNew);

const tableSkelOld = `const TableSkeleton = () => (
  <GlassCard>
    <div className="flex items-center justify-between mb-5">
      <Skel className="h-5 w-32" />
      <Skel className="h-9 w-64" />
    </div>
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skel key={i} className="h-12 w-full" />
      ))}
    </div>
  </GlassCard>
);`;

const tableSkelNew = `const TableSkeleton = () => (
  <GlassCard>
    <div className="flex items-center justify-between mb-6">
      <Skel className="h-6 w-32 rounded-lg" />
      <Skel className="h-10 w-64 rounded-xl" />
    </div>
    <div className="space-y-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skel key={i} className="h-14 w-full rounded-xl" />
      ))}
    </div>
  </GlassCard>
);`;
content = content.replace(tableSkelOld, tableSkelNew);

// 3. Upgrade EmptyState
const emptyStateOld = `const EmptyState = ({ icon: Icon, message }: { icon: React.ElementType; message: string }) => (
  <div className="flex flex-col items-center justify-center py-16 text-center">
    <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4">
      <Icon className="w-8 h-8 text-slate-400" />
    </div>
    <p className="text-sm text-slate-500 max-w-xs">{message}</p>
  </div>
);`;

const emptyStateNew = `const EmptyState = ({ icon: Icon, message }: { icon: React.ElementType; message: string }) => (
  <motion.div variants={itemVariants} className="flex flex-col items-center justify-center py-20 text-center">
    <motion.div 
      animate={{ y: [0, -8, 0] }} 
      transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      className="w-20 h-20 rounded-3xl bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-800 dark:to-slate-800/50 border border-white dark:border-slate-700 flex items-center justify-center mb-6 shadow-xl shadow-slate-200/50 dark:shadow-none"
    >
      <Icon className="w-10 h-10 text-slate-400" />
    </motion.div>
    <p className="text-sm font-medium text-slate-500 max-w-xs leading-relaxed">{message}</p>
  </motion.div>
);`;
content = content.replace(emptyStateOld, emptyStateNew);

// 4. Upgrade ErrorState
const errorStateOld = `const ErrorState = ({ error, onRetry }: { error: string; onRetry?: () => void }) => (
  <div className="flex flex-col items-center justify-center py-12 text-center gap-3">
    <ShieldAlert className="w-10 h-10 text-red-400" />
    <p className="text-sm text-slate-500 max-w-xs">{error}</p>
    {onRetry && (
      <button
        onClick={onRetry}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
      >
        <RefreshCw size={12} /> Retry
      </button>
    )}
  </div>
);`;

const errorStateNew = `const ErrorState = ({ error, onRetry }: { error: string; onRetry?: () => void }) => (
  <motion.div variants={itemVariants} className="flex flex-col items-center justify-center py-16 text-center gap-4">
    <motion.div 
      animate={{ y: [0, -6, 0] }} 
      transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
      className="w-16 h-16 rounded-[1.25rem] bg-red-500/10 border border-red-500/20 flex items-center justify-center shadow-lg shadow-red-500/10"
    >
      <ShieldAlert className="w-8 h-8 text-red-400" />
    </motion.div>
    <p className="text-sm font-medium text-slate-500 max-w-xs leading-relaxed">{error}</p>
    {onRetry && (
      <button
        onClick={onRetry}
        className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:scale-105 active:scale-95 transition-all shadow-sm"
      >
        <RefreshCw size={13} /> Retry Connection
      </button>
    )}
  </motion.div>
);`;
content = content.replace(errorStateOld, errorStateNew);

// 5. Dashboard Tab Grids -> motion.div
content = content.replace(
  /<div className="space-y-5">/g,
  '<motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-5">'
);
content = content.replace(
  /<div className="grid grid-cols-2 md:grid-cols-4 gap-4">/g,
  '<motion.div variants={containerVariants} className="grid grid-cols-2 md:grid-cols-4 gap-4">'
);
content = content.replace(
  /<div className="grid grid-cols-2 md:grid-cols-5 gap-4">/g,
  '<motion.div variants={containerVariants} className="grid grid-cols-2 md:grid-cols-5 gap-4">'
);
content = content.replace(
  /<div className="grid grid-cols-1 lg:grid-cols-3 gap-5">/g,
  '<motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-3 gap-5">'
);
content = content.replace(
  /<div className="grid grid-cols-1 lg:grid-cols-2 gap-5">/g,
  '<motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-2 gap-5">'
);
content = content.replace(/<\/StatCard>\n\s*<\/div>/g, '</StatCard>\n        </motion.div>');
content = content.replace(/<\/GlassCard>\n\s*<\/div>/g, '</GlassCard>\n        </motion.div>'); // Be careful with closing tags

// Replace exactly to avoid breaking
content = content.replace(/<\/div>\n\n      \{\/\* Row 2/g, '</motion.div>\n\n      {/* Row 2');
content = content.replace(/<\/div>\n\n      \{\/\* Row 3/g, '</motion.div>\n\n      {/* Row 3');
content = content.replace(/<\/div>\n\n      \{\/\* Row 4/g, '</motion.div>\n\n      {/* Row 4');
content = content.replace(/<\/div>\n\n      \{\/\* Row 5/g, '</motion.div>\n\n      {/* Row 5');

// Update Charts Tooltip for Recharts Glass Effect
content = content.replace(
  /<Tooltip\n\s*cursor=\{\{ fill: "rgba\(148,163,184,0.05\)" \}\}\n\s*contentStyle=\{\{ backgroundColor: "rgba\(15,23,42,0.9\)", border: "1px solid rgba\(255,255,255,0.1\)", borderRadius: "10px", fontSize: "12px" \}\}\n\s*\/>/g,
  `<Tooltip
                cursor={{ fill: "rgba(148,163,184,0.05)" }}
                contentStyle={{ backgroundColor: "rgba(15,23,42,0.6)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", fontSize: "12px", boxShadow: "0 8px 32px rgba(0,0,0,0.1)" }}
                itemStyle={{ color: "#fff", fontWeight: 600 }}
              />`
);

content = content.replace(
  /<Tooltip contentStyle=\{\{ backgroundColor: "rgba\(15,23,42,0.9\)", border: "1px solid rgba\(255,255,255,0.1\)", borderRadius: "10px", fontSize: "12px" \}\} \/>/g,
  `<Tooltip contentStyle={{ backgroundColor: "rgba(15,23,42,0.6)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", fontSize: "12px", boxShadow: "0 8px 32px rgba(0,0,0,0.1)" }} itemStyle={{ color: "#fff", fontWeight: 600 }} />`
);

// CRUD Tab & Students Tab - Premium Tables
// Add motion to tbody and rows
content = content.replace(
  /<tbody className="divide-y divide-slate-100 dark:divide-slate-800\/50">/g,
  `<motion.tbody variants={containerVariants} initial="hidden" animate="show" className="divide-y divide-slate-100 dark:divide-slate-800/50">`
);
content = content.replace(/<\/tbody>/g, '</motion.tbody>');

content = content.replace(
  /<tr key=\{user.id\} className="hover:bg-slate-50\/50 dark:hover:bg-slate-800\/20 transition-colors">/g,
  `<motion.tr variants={itemVariants} key={user.id} className="hover:bg-purple-50/50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer group">`
);

content = content.replace(
  /<tr key=\{row.id\} className="hover:bg-slate-50\/50 dark:hover:bg-slate-800\/20 transition-colors">/g,
  `<motion.tr variants={itemVariants} key={row.id} className="hover:bg-purple-50/50 dark:hover:bg-slate-800/40 transition-colors group">`
);

// Add sticky to thead
content = content.replace(
  /<thead className="bg-slate-50\/80 dark:bg-slate-800\/50">/g,
  `<thead className="bg-slate-50/90 dark:bg-slate-900/90 backdrop-blur-md sticky top-0 z-10 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">`
);

fs.writeFileSync('src/pages/Admin.tsx', content);
