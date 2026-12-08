"use client";

import { AlertCircleIcon, CheckIcon, Loader2Icon } from "lucide-react";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type { RoomThreadItem } from "@/types/workbench";

interface RoomThreadRailProps {
  threads: RoomThreadItem[];
  activeThreadId: string | null;
  streamingByThread: Record<string, StreamingDraftState>;
  onSelectThread: (threadId: string) => void;
}

function getToneClass(tone?: string): string {
  switch (tone) {
    case "blue":
      return "bg-blue-600 text-white";
    case "emerald":
      return "bg-emerald-600 text-white";
    case "amber":
      return "bg-amber-600 text-white";
    case "violet":
      return "bg-violet-600 text-white";
    default:
      return "bg-foreground text-background";
  }
}

function formatElapsed(startedAt: string, finishedAt: string | undefined, nowMs: number): string {
  const startMs = new Date(startedAt).getTime();
  if (Number.isNaN(startMs)) return "";
  const endMs = finishedAt ? new Date(finishedAt).getTime() : nowMs;
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m${rem > 0 ? `${rem}s` : ""}`;
}

export function RoomThreadRail({
  threads,
  activeThreadId,
  streamingByThread,
  onSelectThread,
}: RoomThreadRailProps): ReactElement | null {
  const hasRunning = threads.some(
    (t) => t.status === "running" || Boolean(streamingByThread[t.id])
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);

  const sortedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      const aRunning = a.status === "running" || Boolean(streamingByThread[a.id]) ? 1 : 0;
      const bRunning = b.status === "running" || Boolean(streamingByThread[b.id]) ? 1 : 0;
      if (aRunning !== bRunning) return bRunning - aRunning;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [threads, streamingByThread]);

  if (sortedThreads.length === 0) return null;

  return (
    <aside
      aria-label="活跃任务会话栏"
      className="relative z-10 flex w-[54px] shrink-0 flex-col items-center gap-2.5 border-l bg-muted/20 py-3"
    >
      {sortedThreads.map((thread) => {
        const stream = streamingByThread[thread.id];
        const isRunning = thread.status === "running" || Boolean(stream);
        const isFailed = !isRunning && thread.status === "failed";
        const isCompleted = !isRunning && thread.status === "completed";
        const isShared = Boolean(thread.sharedMessageId);
        const isSelected = activeThreadId === thread.id;
        const elapsed = formatElapsed(
          thread.startedAt,
          isRunning ? undefined : thread.finishedAt,
          nowMs
        );

        const activeTool = stream?.toolCalls.find((tc) => tc.status === "running");
        const liveStatusText = isRunning
          ? activeTool
            ? `正在执行 ${activeTool.name.replace(/^mcp__kova__/, "")}…`
            : thread.statusSummary || "正在处理中…"
          : isFailed
            ? thread.error || "执行失败"
            : isShared
              ? "已分享总结到群聊"
              : thread.statusSummary || "已完成处理";

        return (
          <div key={thread.id} className="group/rail relative flex w-full justify-center">
            {isSelected && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-r-full bg-foreground"
              />
            )}

            <button
              type="button"
              aria-label={`${thread.agentName}：${thread.title}`}
              aria-pressed={isSelected}
              onClick={() => onSelectThread(thread.id)}
              className={cn(
                "relative flex size-9.5 items-center justify-center rounded-full transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                isSelected && "scale-105"
              )}
            >
              {/* Animated Outer Status Ring */}
              {isRunning ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[conic-gradient(from_0deg,theme(colors.violet.500),theme(colors.sky.400),theme(colors.emerald.400),theme(colors.violet.500))] p-[2px] motion-safe:animate-spin"
                >
                  <span className="block size-full rounded-full bg-popover" />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-0 rounded-full border-2 transition-colors",
                    isFailed
                      ? "border-destructive/80"
                      : isCompleted && !isShared
                        ? "border-emerald-500/80"
                        : "border-border/90"
                  )}
                />
              )}

              {/* Avatar Core */}
              {thread.agentSource === "runtime" ? (
                <span className="relative flex size-7.5 items-center justify-center rounded-full bg-background shadow-2xs">
                  <ProductBrandIcon hint={thread.brandHint} className="size-4" />
                </span>
              ) : (
                <span
                  className={cn(
                    "relative flex size-7.5 items-center justify-center rounded-full text-[10.5px] font-semibold shadow-2xs",
                    getToneClass(thread.avatarTone)
                  )}
                >
                  {(thread.avatarText || thread.agentName).slice(0, 2)}
                </span>
              )}

              {/* Bottom-Right Micro Status Badge */}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full border border-background shadow-2xs",
                  isRunning
                    ? "bg-violet-600 text-white"
                    : isFailed
                      ? "bg-destructive text-white"
                      : isShared
                        ? "bg-muted text-muted-foreground"
                        : "bg-emerald-500 text-white"
                )}
              >
                {isRunning ? (
                  <Loader2Icon className="size-2.5 animate-spin" />
                ) : isFailed ? (
                  <AlertCircleIcon className="size-2.5" />
                ) : (
                  <CheckIcon className="size-2.5" />
                )}
              </span>
            </button>

            {/* Hover Preview Card (to the left of the rail) */}
            <div
              role="tooltip"
              className="pointer-events-none invisible absolute top-1/2 right-[calc(100%+8px)] z-40 w-60 -translate-y-1/2 rounded-xl border bg-popover p-2.5 text-left opacity-0 shadow-lg transition-all duration-150 group-focus-within/rail:visible group-focus-within/rail:opacity-100 group-hover/rail:visible group-hover/rail:opacity-100"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-foreground">
                  {thread.title}
                </span>
                {elapsed && (
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                    {elapsed}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className="truncate font-medium text-foreground/80">{thread.agentName}</span>
                <span>·</span>
                <span className="truncate">{thread.createdByName} 发起</span>
              </div>
              <p
                className={cn(
                  "mt-1.5 line-clamp-2 text-[11px] leading-snug",
                  isFailed
                    ? "text-destructive"
                    : isRunning
                      ? "text-violet-600 dark:text-violet-300"
                      : "text-muted-foreground"
                )}
              >
                {liveStatusText}
              </p>
            </div>
          </div>
        );
      })}
    </aside>
  );
}
