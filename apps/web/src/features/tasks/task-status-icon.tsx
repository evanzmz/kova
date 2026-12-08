"use client";

import {
  BanIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { TASK_STATUS_LABEL, type TaskStatus } from "@/types/workbench";

/**
 * UI task status icons built with Lucide React icons.
 */
export function TaskStatusIcon({
  status,
  className,
}: {
  status: TaskStatus;
  className?: string;
}): ReactElement {
  const baseClass = cn("size-4 shrink-0", className);

  switch (status) {
    case "backlog":
      return <CircleDashedIcon aria-hidden="true" className={cn(baseClass, "text-zinc-400")} />;
    case "todo":
      return <CircleIcon aria-hidden="true" className={cn(baseClass, "text-slate-500")} />;
    case "in_progress":
      return <CircleDotIcon aria-hidden="true" className={cn(baseClass, "text-amber-500")} />;
    case "in_review":
      return <CheckCircle2Icon aria-hidden="true" className={cn(baseClass, "text-emerald-600")} />;
    case "blocked":
      return <BanIcon aria-hidden="true" className={cn(baseClass, "text-rose-500")} />;
  }
}

/**
 * Icon-only status indicator with hover tooltip showing Chinese status label.
 */
export function TaskStatusTooltipIcon({
  status,
  className,
}: {
  status: TaskStatus;
  className?: string;
}): ReactElement {
  const label = TASK_STATUS_LABEL[status];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            aria-label={`状态：${label}`}
            className="inline-flex shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        }
      >
        <TaskStatusIcon status={status} className={className} />
      </TooltipTrigger>
      <TooltipPopup>状态：{label}</TooltipPopup>
    </Tooltip>
  );
}
