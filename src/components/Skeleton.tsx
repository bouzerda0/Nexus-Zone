 
import React from "react";
import { cn } from "@/lib/utils";

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {}

export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      className={cn("animate-pulse bg-slate-300/40 dark:bg-slate-700/40 rounded-xl", className)}
      {...props}
    />
  );
}
