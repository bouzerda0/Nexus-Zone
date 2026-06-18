 
import React from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  description: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export function EmptyState({ title, description, icon: Icon, className, ...props }: EmptyStateProps) {
  return (
    <div 
      className={cn(
        "flex flex-col items-center justify-center p-12 text-center bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-3xl",
        className
      )}
      {...props}
    >
      {Icon && (
        <div className="p-4 rounded-full bg-slate-200/50 dark:bg-slate-800/50 mb-4">
          <Icon className="w-8 h-8 text-slate-500 dark:text-slate-400" />
        </div>
      )}
      <h3 className="text-xl font-semibold mb-2 text-slate-900 dark:text-white">{title}</h3>
      <p className="text-slate-600 dark:text-slate-400 max-w-sm mb-4">{description}</p>
      {props.children}
    </div>
  );
}
