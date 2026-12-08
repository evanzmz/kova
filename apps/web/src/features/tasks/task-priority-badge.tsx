"use client";

import { FlameIcon, SignalHighIcon, SignalLowIcon, SignalMediumIcon } from "lucide-react";
import type { ReactElement } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { TASK_PRIORITY_LABEL, type TaskPriority } from "@/types/workbench";

const PRIORITY_STYLE: Record<TaskPriority, { pill: string; icon: string; badgeBg: string }> = {
  urgent: {
    pill: "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
    icon: "text-rose-600 dark:text-rose-400",
    badgeBg: "bg-rose-500/10 hover:bg-rose-500/15",
  },
  high: {
    pill: "border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
    icon: "text-amber-600 dark:text-amber-400",
    badgeBg: "bg-amber-500/10 hover:bg-amber-500/15",
  },
  medium: {
    pill: "border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
    icon: "text-sky-600 dark:text-sky-400",
    badgeBg: "bg-sky-500/10 hover:bg-sky-500/15",
  },
  low: {
    pill: "border-border bg-muted/60 text-muted-foreground",
    icon: "text-muted-foreground",
    badgeBg: "bg-muted/70 hover:bg-muted",
  },
};

export function TaskPriorityIcon({
  priority,
  className,
}: {
  priority: TaskPriority;
  className?: string;
}): ReactElement {
  const color = PRIORITY_STYLE[priority].icon;
  switch (priority) {
    case "urgent":
      return <FlameIcon aria-hidden="true" className={cn("size-3.5 shrink-0", color, className)} />;
    case "high":
      return (
        <SignalHighIcon aria-hidden="true" className={cn("size-3.5 shrink-0", color, className)} />
      );
    case "medium":
      return (
        <SignalMediumIcon
          aria-hidden="true"
          className={cn("size-3.5 shrink-0", color, className)}
        />
      );
    case "low":
      return (
        <SignalLowIcon aria-hidden="true" className={cn("size-3.5 shrink-0", color, className)} />
      );
  }
}

/**
 * Icon-only priority indicator with hover tooltip showing Chinese priority label.
 */
export function TaskPriorityTooltipIcon({
  priority,
  className,
}: {
  priority: TaskPriority;
  className?: string;
}): ReactElement {
  const label = TASK_PRIORITY_LABEL[priority];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            aria-label={`优先级：${label}`}
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              PRIORITY_STYLE[priority].badgeBg,
              className
            )}
          />
        }
      >
        <TaskPriorityIcon priority={priority} className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup>优先级：{label}</TooltipPopup>
    </Tooltip>
  );
}

export function TaskPriorityBadge({
  priority,
  compact = false,
  className,
}: {
  priority: TaskPriority;
  compact?: boolean;
  className?: string;
}): ReactElement {
  const style = PRIORITY_STYLE[priority];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border font-medium",
        compact ? "px-1.5 py-0.5 text-[10.5px]" : "px-2 py-0.5 text-xs",
        style.pill,
        className
      )}
    >
      <TaskPriorityIcon priority={priority} className={compact ? "size-3" : "size-3.5"} />
      <span>{TASK_PRIORITY_LABEL[priority]}</span>
    </span>
  );
}
