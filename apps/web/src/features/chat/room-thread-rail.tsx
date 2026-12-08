"use client";

import { AlertCircleIcon, CheckIcon, CircleIcon, Loader2Icon, UsersIcon } from "lucide-react";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type { RoomTeamTaskItem, RoomThreadItem } from "@/types/workbench";

interface RoomThreadRailProps {
  threads: RoomThreadItem[];
  teamTasksByThread: Record<string, RoomTeamTaskItem[]>;
  activeThreadId: string | null;
  streamingByThread: Record<string, StreamingDraftState>;
  streamingByTeamTask: Record<string, StreamingDraftState>;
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
  teamTasksByThread,
  activeThreadId,
  streamingByThread,
  streamingByTeamTask,
  onSelectThread,
}: RoomThreadRailProps): ReactElement | null {
  const isThreadEffectivelyRunning = (thread: RoomThreadItem): boolean => {
    if (thread.status === "running" || Boolean(streamingByThread[thread.id])) return true;
    if (thread.kind === "team") {
      const tasks = teamTasksByThread[thread.id] ?? [];
      return tasks.some(
        (t) => t.status === "running" || t.status === "queued" || Boolean(streamingByTeamTask[t.id])
      );
    }
    return false;
  };

  const hasRunning = threads.some(isThreadEffectivelyRunning);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);

  const sortedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      const aRunning = isThreadEffectivelyRunning(a) ? 1 : 0;
      const bRunning = isThreadEffectivelyRunning(b) ? 1 : 0;
      if (aRunning !== bRunning) return bRunning - aRunning;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, streamingByThread, teamTasksByThread, streamingByTeamTask]);

  if (sortedThreads.length === 0) return null;

  return (
    <aside
      aria-label="活跃任务会话栏"
      className="relative z-10 flex w-[54px] shrink-0 flex-col items-center gap-2.5 border-l bg-muted/20 py-3"
    >
      {sortedThreads.map((thread) => {
        const isTeam = thread.kind === "team";
        const teamTasks = isTeam ? (teamTasksByThread[thread.id] ?? []) : [];
        const stream = streamingByThread[thread.id];
        const isRunning = isThreadEffectivelyRunning(thread);
        const isFailed =
          !isRunning && (thread.status === "failed" || thread.teamPhase === "waiting_human");
        const isCompleted = !isRunning && thread.status === "completed";
        const isShared = Boolean(thread.sharedMessageId);
        const isSelected = activeThreadId === thread.id;
        const elapsed = formatElapsed(
          thread.startedAt,
          isRunning ? undefined : thread.finishedAt,
          nowMs
        );

        const activeTool = stream?.toolCalls.find((tc) => tc.status === "running");
        const completedCount = teamTasks.filter((t) => t.status === "completed").length;
        const effectiveTotal = teamTasks.filter((t) => t.status !== "cancelled").length;
        const memberCount = thread.teamMembers?.length ?? 0;

        const liveStatusText = isRunning
          ? isTeam && effectiveTotal > 0
            ? `并行协作中 · ${completedCount}/${effectiveTotal} 完成`
            : activeTool
              ? `正在执行 ${activeTool.name.replace(/^mcp__kova__/, "")}…`
              : thread.statusSummary || "正在处理中…"
          : isFailed
            ? thread.error || thread.statusSummary || "部分任务需人工处理"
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
              aria-label={`${isTeam ? "Agent Team" : thread.agentName}：${thread.title}`}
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
              {isTeam ? (
                <span className="relative flex size-7.5 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 text-[10px] font-semibold text-white shadow-2xs">
                  <UsersIcon aria-hidden="true" className="size-3.5" />
                </span>
              ) : thread.agentSource === "runtime" ? (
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
                  "absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full border border-background font-mono text-[8.5px] font-semibold shadow-2xs",
                  isRunning
                    ? "bg-violet-600 text-white"
                    : isFailed
                      ? "bg-destructive text-white"
                      : isShared
                        ? "bg-muted text-muted-foreground"
                        : "bg-emerald-500 text-white"
                )}
              >
                {isTeam && !isFailed && memberCount > 1 ? (
                  <span>{memberCount}</span>
                ) : isRunning ? (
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
              className="pointer-events-none invisible absolute top-1/2 right-[calc(100%+8px)] z-40 w-64 -translate-y-1/2 rounded-xl border bg-popover p-2.5 text-left opacity-0 shadow-lg transition-all duration-150 group-focus-within/rail:visible group-focus-within/rail:opacity-100 group-hover/rail:visible group-hover/rail:opacity-100"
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
                <span className="truncate font-medium text-foreground/80">
                  {isTeam ? `Agent Team · Kova 统筹` : thread.agentName}
                </span>
                <span>·</span>
                <span className="truncate">{thread.createdByName} 发起</span>
              </div>

              {isTeam && teamTasks.length > 0 && (
                <div className="mt-2 space-y-1 border-t pt-1.5">
                  {teamTasks.slice(0, 4).map((task) => {
                    const taskRunning =
                      task.status === "running" ||
                      task.status === "queued" ||
                      Boolean(streamingByTeamTask[task.id]);
                    return (
                      <div key={task.id} className="flex items-center gap-1.5 text-[10.5px]">
                        {taskRunning ? (
                          <Loader2Icon className="size-2.5 shrink-0 animate-spin text-violet-500" />
                        ) : task.status === "completed" ? (
                          <CheckIcon className="size-2.5 shrink-0 text-emerald-500" />
                        ) : task.status === "failed" ? (
                          <AlertCircleIcon className="size-2.5 shrink-0 text-destructive" />
                        ) : (
                          <CircleIcon className="size-2.5 shrink-0 text-muted-foreground/60" />
                        )}
                        <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground">
                          T{task.seq}
                        </span>
                        <span className="shrink-0 font-medium text-foreground/80">
                          {task.assigneeName}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {task.title}
                        </span>
                      </div>
                    );
                  })}
                  {teamTasks.length > 4 && (
                    <div className="text-[10px] text-muted-foreground">
                      +{teamTasks.length - 4} 项子任务…
                    </div>
                  )}
                </div>
              )}

              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    isRunning
                      ? "bg-violet-500"
                      : isFailed
                        ? "bg-destructive"
                        : isShared
                          ? "bg-muted-foreground/60"
                          : "bg-emerald-500"
                  )}
                />
                <span className="truncate">{liveStatusText}</span>
              </div>
            </div>
          </div>
        );
      })}
    </aside>
  );
}
