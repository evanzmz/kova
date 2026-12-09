"use client";

import { BotIcon, CloudIcon, LaptopIcon } from "lucide-react";
import type { ReactElement } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { TaskExecutorOption } from "./task-agent-options";

interface TaskExecutorSelectProps {
  options: TaskExecutorOption[];
  value: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  triggerClassName?: string;
  onValueChange: (value: string) => void;
}

export function TaskExecutorSelect({
  options,
  value,
  disabled = false,
  ariaLabel = "选择执行智能体",
  title = "由人类负责人选择使用哪个 Agent 执行",
  triggerClassName,
  onValueChange,
}: TaskExecutorSelectProps): ReactElement {
  const activeOption = options.find((opt) => opt.value === value) ?? options[0];
  const selectItems = options.map((opt) => ({ value: opt.value, label: opt.label }));

  return (
    <Select
      items={selectItems}
      disabled={disabled}
      value={activeOption?.value ?? "__cloud__"}
      onValueChange={(nextValue) => {
        if (nextValue) onValueChange(nextValue);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={ariaLabel}
        title={title}
        className={cn(
          "h-7 min-w-0 border-border/70 bg-background text-xs shadow-none",
          triggerClassName
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {activeOption?.kind === "cloud" ? (
            <CloudIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/80" />
          ) : activeOption?.kind === "custom" ? (
            <BotIcon aria-hidden="true" className="size-3.5 shrink-0 text-violet-600" />
          ) : (
            <ProductBrandIcon hint={activeOption?.brandHint} className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{activeOption?.label}</span>
        </span>
      </SelectTrigger>
      <SelectPopup className="w-[272px]">
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            <span className="flex w-full items-center gap-2">
              {opt.kind === "cloud" ? (
                <CloudIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/80" />
              ) : opt.kind === "custom" ? (
                <BotIcon aria-hidden="true" className="size-3.5 shrink-0 text-violet-600" />
              ) : (
                <ProductBrandIcon hint={opt.brandHint} className="size-3.5 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{opt.label}</span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 text-[10px]",
                  opt.online ? "text-emerald-600" : "text-muted-foreground"
                )}
              >
                {opt.kind === "local" && <LaptopIcon aria-hidden="true" className="size-3" />}
                {opt.subLabel}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
