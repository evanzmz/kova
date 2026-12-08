"use client";

import { AlertCircleIcon, CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { ToolCallTrace } from "@/types/workbench";

export interface ChatExecutionTraceProps {
  thinking?: string | null;
  toolCalls?: ToolCallTrace[] | null;
  isStreaming?: boolean;
  hasAnswer?: boolean;
  className?: string;
}

interface ResolvedToolMeta {
  label: string;
  rawId: string;
}

const KNOWN_TOOL_LABELS: Record<string, string> = {
  kova_team_plan_and_dispatch: "派发协作分工",
  kova_team_add_tasks: "追加协作子任务",
  kova_team_retry_task: "重跑协作子任务",
  kova_team_cancel_task: "取消协作子任务",
  kova_team_get_board: "查看协作任务板",
  kova_get_workspace_overview: "查看工作区概览",
  kova_list_rooms: "列出频道",
  kova_get_room_messages: "读取频道消息",
  kova_post_room_message: "发送频道消息",
  kova_list_tasks: "列出任务",
  kova_get_task: "查看任务详情",
  kova_create_task: "创建任务",
  kova_update_task: "更新任务",
  kova_add_task_comment: "添加任务评论",
  kova_list_volume_files: "浏览工作区文件",
  kova_read_volume_file: "读取工作区文件",
  kova_write_volume_file: "写入工作区文件",
  bash: "执行终端命令",
  run_command: "执行命令",
  read: "读取文件",
  read_file: "读取文件",
  view_file: "查看文件",
  grep: "搜索代码",
  grep_search: "搜索代码",
  find: "查找文件",
  find_by_name: "查找文件",
  glob: "匹配文件",
  ls: "列出目录",
  list_dir: "列出目录",
  write: "写入文件",
  write_file: "写入文件",
  write_to_file: "写入文件",
  edit: "编辑文件",
  edit_file: "编辑文件",
  multiedit: "批量编辑",
  web_search: "联网搜索",
  search_web: "联网搜索",
  web_fetch: "抓取网页",
  fetch: "请求网页",
};

function resolveToolMeta(rawName: string): ResolvedToolMeta {
  const normalized = rawName.startsWith("mcp__kova__")
    ? rawName.slice("mcp__kova__".length)
    : rawName;
  const lower = normalized.toLowerCase();

  const direct = KNOWN_TOOL_LABELS[lower];
  if (direct) return { label: direct, rawId: normalized };

  if (rawName.startsWith("mcp__")) {
    const parts = rawName.slice("mcp__".length).split("__");
    const server = parts[0] ?? "mcp";
    const method = parts.slice(1).join("_") || rawName;
    return { label: `${server} · ${method}`, rawId: normalized };
  }

  return { label: normalized, rawId: normalized };
}

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.max(0, Math.round(durationMs))}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function summarizeToolInput(input?: string): string | null {
  if (!input?.trim()) return null;
  const trimmed = input.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const priorityKeys = [
        "command",
        "CommandLine",
        "cmd",
        "path",
        "file_path",
        "filePath",
        "TargetFile",
        "AbsolutePath",
        "Path",
        "query",
        "pattern",
        "url",
        "title",
        "scope",
        "taskRef",
        "roomId",
        "taskId",
      ];
      for (const key of priorityKeys) {
        const val = parsed[key];
        if (typeof val === "string" && val.trim()) {
          const oneLine = val.replace(/\s+/g, " ").trim();
          return oneLine.length > 64 ? `${oneLine.slice(0, 64)}…` : oneLine;
        }
      }
      if (Array.isArray(parsed.tasks)) {
        return `${parsed.tasks.length} 项子任务`;
      }
      const firstScalar = Object.entries(parsed).find(
        ([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean"
      );
      if (firstScalar) {
        const valStr = String(firstScalar[1]).replace(/\s+/g, " ").trim();
        const combined = `${firstScalar[0]}=${valStr}`;
        return combined.length > 64 ? `${combined.slice(0, 64)}…` : combined;
      }
    } catch {
      // Fall through to plain-text preview
    }
  }
  const oneLine = trimmed.replace(/\s+/g, " ");
  return oneLine.length > 64 ? `${oneLine.slice(0, 64)}…` : oneLine;
}

function SparkleFourPointIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className={cn("size-3.5 shrink-0", className)}
    >
      <path
        d="M8 1.5C8.5 5.2 10.8 7.5 14.5 8C10.8 8.5 8.5 10.8 8 14.5C7.5 10.8 5.2 8.5 1.5 8C5.2 7.5 7.5 5.2 8 1.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

function CopyMiniButton({ text, label }: { text: string; label: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = (): void => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        handleCopy();
      }}
      aria-label={label}
      title={copied ? "已复制" : label}
      className={cn(
        "inline-flex size-5 items-center justify-center rounded border border-border/60 bg-background/90 text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground",
        copied && "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      )}
    >
      {copied ? (
        <CheckIcon aria-hidden="true" className="size-2.5" />
      ) : (
        <CopyIcon aria-hidden="true" className="size-2.5" />
      )}
    </button>
  );
}

function ToolStepItem({ tool }: { tool: ToolCallTrace }): ReactElement {
  const meta = resolveToolMeta(tool.name);
  const isRunning = tool.status === "running";
  const isError = tool.status === "error";
  const hasDetail = Boolean(tool.input?.trim() || tool.output?.trim());
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen !== null ? userOpen : isError && hasDetail;
  const itemRef = useRef<HTMLDivElement | null>(null);
  const inputSummary = useMemo(() => summarizeToolInput(tool.input), [tool.input]);

  const handleToggle = (): void => {
    const next = !open;
    setUserOpen(next);
    if (next) {
      requestAnimationFrame(() => {
        itemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };

  return (
    <div ref={itemRef} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={handleToggle}
        className={cn(
          "-mx-1.5 flex min-h-7 w-[calc(100%+12px)] min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px] transition-colors select-none",
          open ? "bg-muted/55" : "hover:bg-muted/45"
        )}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
          {isRunning ? (
            <span className="size-3 rounded-full border-[1.5px] border-border border-t-foreground/75 motion-safe:animate-spin" />
          ) : isError ? (
            <AlertCircleIcon className="size-3.5 text-destructive" />
          ) : (
            <CheckIcon className="size-3.5 text-muted-foreground/75" />
          )}
        </span>

        <span
          title={meta.rawId}
          className={cn(
            "shrink-0 font-medium",
            isError ? "text-destructive" : "text-foreground/90"
          )}
        >
          {meta.label}
        </span>

        {inputSummary ? (
          <span
            title={inputSummary}
            className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground"
          >
            {inputSummary}
          </span>
        ) : (
          <span className="flex-1" />
        )}

        {isError ? (
          <span className="shrink-0 text-[11px] font-medium text-destructive">失败</span>
        ) : !isRunning && typeof tool.durationMs === "number" ? (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground/70 tabular-nums">
            {formatDurationMs(tool.durationMs)}
          </span>
        ) : null}
      </button>

      {open && (
        <div className="mt-1 mb-1.5 space-y-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <span>工具</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/85">
              {meta.rawId}
            </code>
          </div>

          {tool.input?.trim() ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  输入
                </span>
                <CopyMiniButton text={tool.input} label="复制工具输入" />
              </div>
              <pre className="max-h-40 overflow-auto rounded-md border border-border/55 bg-background/90 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-foreground/85">
                {tool.input}
              </pre>
            </div>
          ) : null}

          {tool.output?.trim() ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  <span>{isError ? "错误输出" : "输出"}</span>
                  {tool.outputTruncated && (
                    <span className="rounded bg-amber-500/12 px-1 py-0.5 text-[9.5px] font-normal text-amber-700 normal-case dark:text-amber-300">
                      已截断
                    </span>
                  )}
                </span>
                <CopyMiniButton text={tool.output} label="复制工具输出" />
              </div>
              <pre
                className={cn(
                  "max-h-52 overflow-auto rounded-md border px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap",
                  isError
                    ? "border-destructive/30 bg-destructive/[0.05] text-destructive dark:text-red-300"
                    : "border-border/55 bg-background/90 text-foreground/80"
                )}
              >
                {tool.output}
              </pre>
            </div>
          ) : null}

          {!hasDetail && (
            <p className="m-0 text-[11px] text-muted-foreground">
              {isRunning ? "工具正在执行，完成后展示结果…" : "无输入输出明细。"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ThinkingStepItem({
  step,
  isActivelyRunning,
}: {
  step: ToolCallTrace;
  isActivelyRunning: boolean;
}): ReactElement | null {
  const text = step.text?.trim() ?? "";
  if (!text) return null;

  return (
    <div className="group/think-seg relative py-0.5">
      <div className="absolute top-0 right-0 opacity-0 transition-opacity group-hover/think-seg:opacity-100 focus-within:opacity-100">
        <CopyMiniButton text={text} label="复制思考片段" />
      </div>
      <div className="pr-6 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
        {text}
        {isActivelyRunning && (
          <span
            aria-hidden="true"
            className="ml-1 inline-block h-3.5 w-1 translate-y-0.5 rounded-[1px] bg-foreground/50 motion-safe:animate-caret-blink"
          />
        )}
      </div>
    </div>
  );
}

/**
 * Minimal inline thinking & execution trace inspired by Beautiful UI's Thinking State:
 * - Borderless, inline header with subtle monochrome shimmer while active
 * - Single 1px vertical hairline spine anchored under the 4-point sparkle
 * - Smooth grid-template-rows expand/collapse, auto-collapsing once the final answer begins
 */
export function ChatExecutionTrace({
  thinking,
  toolCalls,
  isStreaming = false,
  hasAnswer = false,
  className,
}: ChatExecutionTraceProps): ReactElement | null {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const steps = useMemo<ToolCallTrace[]>(() => {
    const raw = Array.isArray(toolCalls) ? toolCalls : [];
    const hasInterleavedThinking = raw.some((item) => item.kind === "thinking");
    if (hasInterleavedThinking) {
      return raw.filter((item) => item.kind !== "thinking" || Boolean(item.text?.trim()));
    }
    const result: ToolCallTrace[] = [];
    const legacyThinking = thinking?.trim();
    if (legacyThinking) {
      result.push({
        id: "legacy-think-1",
        kind: "thinking",
        name: "thinking",
        status: isStreaming && !hasAnswer && raw.length === 0 ? "running" : "done",
        text: legacyThinking,
      });
    }
    for (const item of raw) {
      result.push(item);
    }
    return result;
  }, [thinking, toolCalls, isStreaming, hasAnswer]);

  const toolSteps = useMemo(
    () => steps.filter((s) => s.kind !== "thinking" && s.kind !== "note"),
    [steps]
  );
  const failedToolCount = useMemo(
    () => toolSteps.filter((s) => s.status === "error").length,
    [toolSteps]
  );
  const runningStep = useMemo(
    () => [...steps].reverse().find((s) => s.status === "running"),
    [steps]
  );
  const totalDurationMs = useMemo(() => {
    let sum = 0;
    let hasAny = false;
    for (const tool of toolSteps) {
      if (typeof tool.durationMs === "number") {
        sum += tool.durationMs;
        hasAny = true;
      }
    }
    return hasAny ? sum : undefined;
  }, [toolSteps]);

  const isInProcess = isStreaming && (!hasAnswer || Boolean(runningStep));
  const isOpen = userOpen !== null ? userOpen : isInProcess;

  useEffect(() => {
    if (!isInProcess || !isOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [steps, isInProcess, isOpen]);

  if (steps.length === 0) return null;

  let headerLabel: string;
  if (isInProcess) {
    headerLabel =
      runningStep && runningStep.kind !== "thinking"
        ? `正在${resolveToolMeta(runningStep.name).label}`
        : "思考中";
  } else if (toolSteps.length > 0 && totalDurationMs !== undefined) {
    headerLabel = `已思考 · ${toolSteps.length} 步 · ${formatDurationMs(totalDurationMs)}`;
  } else if (toolSteps.length > 0) {
    headerLabel = `已思考 · ${toolSteps.length} 步`;
  } else {
    headerLabel = "已思考";
  }

  return (
    <div className={cn("min-w-0", className)}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setUserOpen(!isOpen)}
        className="group/trigger -mx-1.5 inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[13px] font-medium transition-colors select-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
      >
        <SparkleFourPointIcon
          className={cn(
            "transition-colors",
            isInProcess
              ? "text-foreground/75"
              : "text-muted-foreground group-hover/trigger:text-foreground/80"
          )}
        />

        <span
          className={cn(
            "truncate",
            isInProcess
              ? "bg-[linear-gradient(90deg,var(--muted-foreground)_35%,var(--foreground)_50%,var(--muted-foreground)_65%)] bg-[length:200%_100%] bg-clip-text text-transparent motion-safe:animate-thinking-shimmer"
              : "text-muted-foreground transition-colors group-hover/trigger:text-foreground/85"
          )}
        >
          {headerLabel}
        </span>

        {failedToolCount > 0 && !isInProcess && (
          <span className="shrink-0 text-[11.5px] font-normal text-destructive">
            · {failedToolCount} 项失败
          </span>
        )}

        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/75 transition-transform duration-300",
            isOpen && "rotate-180"
          )}
        />
      </button>

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]",
          isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}
      >
        <div className="overflow-hidden">
          <div className="relative mt-0.5 ml-[6px] pl-4">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-1.5 left-0 w-px bg-border"
            />
            <div ref={scrollRef} className="max-h-[380px] space-y-1 overflow-y-auto py-0.5 pr-1">
              {steps.map((step) => {
                if (step.kind === "thinking") {
                  return (
                    <ThinkingStepItem
                      key={step.id}
                      step={step}
                      isActivelyRunning={isStreaming && step.status === "running"}
                    />
                  );
                }
                if (step.kind === "note") {
                  return step.text ? (
                    <div
                      key={step.id}
                      className="py-0.5 text-[12px] leading-relaxed text-muted-foreground"
                    >
                      {step.text}
                    </div>
                  ) : null;
                }
                return <ToolStepItem key={step.id} tool={step} />;
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
