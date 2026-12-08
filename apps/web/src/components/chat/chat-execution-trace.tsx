"use client";

import type { LucideIcon } from "lucide-react";
import {
  AlertCircleIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  CrownIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PencilIcon,
  PlugIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactElement } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { ToolCallTrace } from "@/types/workbench";

export interface ChatExecutionTraceProps {
  thinking?: string | null;
  toolCalls?: ToolCallTrace[] | null;
  isStreaming?: boolean;
  hasAnswer?: boolean;
  className?: string;
}

type ToolToneKey =
  "workspace" | "team" | "chat" | "task" | "read" | "write" | "shell" | "web" | "mcp" | "neutral";

interface ToolToneStyle {
  badge: string;
  dot: string;
}

const TOOL_TONES: Record<ToolToneKey, ToolToneStyle> = {
  workspace: {
    badge:
      "bg-indigo-500/12 text-indigo-600 ring-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-300",
    dot: "bg-indigo-500",
  },
  team: {
    badge:
      "bg-violet-500/12 text-violet-600 ring-violet-500/20 dark:bg-violet-400/15 dark:text-violet-300",
    dot: "bg-violet-500",
  },
  chat: {
    badge: "bg-blue-500/12 text-blue-600 ring-blue-500/20 dark:bg-blue-400/15 dark:text-blue-300",
    dot: "bg-blue-500",
  },
  task: {
    badge:
      "bg-purple-500/12 text-purple-600 ring-purple-500/20 dark:bg-purple-400/15 dark:text-purple-300",
    dot: "bg-purple-500",
  },
  read: {
    badge: "bg-sky-500/12 text-sky-600 ring-sky-500/20 dark:bg-sky-400/15 dark:text-sky-300",
    dot: "bg-sky-500",
  },
  write: {
    badge:
      "bg-emerald-500/12 text-emerald-600 ring-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  shell: {
    badge:
      "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  web: {
    badge: "bg-rose-500/12 text-rose-600 ring-rose-500/20 dark:bg-rose-400/15 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  mcp: {
    badge: "bg-teal-500/12 text-teal-600 ring-teal-500/20 dark:bg-teal-400/15 dark:text-teal-300",
    dot: "bg-teal-500",
  },
  neutral: {
    badge: "bg-muted text-muted-foreground ring-border/70",
    dot: "bg-muted-foreground",
  },
};

interface ResolvedToolMeta {
  label: string;
  rawId: string;
  icon: LucideIcon;
  tone: ToolToneKey;
}

const KNOWN_TOOL_META: Record<string, Omit<ResolvedToolMeta, "rawId">> = {
  kova_team_plan_and_dispatch: {
    label: "派发协作分工",
    icon: CrownIcon,
    tone: "team",
  },
  kova_team_add_tasks: {
    label: "追加协作子任务",
    icon: CrownIcon,
    tone: "team",
  },
  kova_team_retry_task: {
    label: "重跑协作子任务",
    icon: CrownIcon,
    tone: "team",
  },
  kova_team_cancel_task: {
    label: "取消协作子任务",
    icon: CrownIcon,
    tone: "team",
  },
  kova_team_get_board: {
    label: "查看协作任务板",
    icon: CrownIcon,
    tone: "team",
  },
  kova_get_workspace_overview: {
    label: "工作区概览",
    icon: LayoutDashboardIcon,
    tone: "workspace",
  },
  kova_list_rooms: {
    label: "列出频道",
    icon: LayoutDashboardIcon,
    tone: "workspace",
  },
  kova_get_room_messages: {
    label: "读取频道消息",
    icon: MessagesSquareIcon,
    tone: "chat",
  },
  kova_post_room_message: {
    label: "发送频道消息",
    icon: SendIcon,
    tone: "chat",
  },
  kova_list_tasks: {
    label: "列出任务",
    icon: ListTodoIcon,
    tone: "task",
  },
  kova_get_task: {
    label: "查看任务详情",
    icon: ListTodoIcon,
    tone: "task",
  },
  kova_create_task: {
    label: "创建任务",
    icon: ListTodoIcon,
    tone: "task",
  },
  kova_update_task: {
    label: "更新任务",
    icon: ListTodoIcon,
    tone: "task",
  },
  kova_add_task_comment: {
    label: "添加任务评论",
    icon: MessageSquarePlusIcon,
    tone: "task",
  },
  kova_list_volume_files: {
    label: "浏览工作区文件",
    icon: FolderOpenIcon,
    tone: "read",
  },
  kova_read_volume_file: {
    label: "读取工作区文件",
    icon: FileTextIcon,
    tone: "read",
  },
  kova_write_volume_file: {
    label: "写入工作区文件",
    icon: PencilIcon,
    tone: "write",
  },
  bash: { label: "执行终端命令", icon: TerminalIcon, tone: "shell" },
  run_command: { label: "执行命令", icon: TerminalIcon, tone: "shell" },
  read: { label: "读取文件", icon: FileTextIcon, tone: "read" },
  read_file: { label: "读取文件", icon: FileTextIcon, tone: "read" },
  view_file: { label: "查看文件", icon: FileTextIcon, tone: "read" },
  grep: { label: "搜索代码", icon: SearchIcon, tone: "read" },
  grep_search: { label: "搜索代码", icon: SearchIcon, tone: "read" },
  find: { label: "查找文件", icon: SearchIcon, tone: "read" },
  find_by_name: { label: "查找文件", icon: SearchIcon, tone: "read" },
  glob: { label: "匹配文件", icon: SearchIcon, tone: "read" },
  ls: { label: "列出目录", icon: FolderOpenIcon, tone: "read" },
  list_dir: { label: "列出目录", icon: FolderOpenIcon, tone: "read" },
  write: { label: "写入文件", icon: PencilIcon, tone: "write" },
  write_file: { label: "写入文件", icon: PencilIcon, tone: "write" },
  write_to_file: { label: "写入文件", icon: PencilIcon, tone: "write" },
  edit: { label: "编辑文件", icon: PencilIcon, tone: "write" },
  edit_file: { label: "编辑文件", icon: PencilIcon, tone: "write" },
  multiedit: { label: "批量编辑", icon: PencilIcon, tone: "write" },
  web_search: { label: "联网搜索", icon: GlobeIcon, tone: "web" },
  search_web: { label: "联网搜索", icon: GlobeIcon, tone: "web" },
  web_fetch: { label: "抓取网页", icon: GlobeIcon, tone: "web" },
  fetch: { label: "请求网页", icon: GlobeIcon, tone: "web" },
};

function resolveToolMeta(rawName: string): ResolvedToolMeta {
  const normalized = rawName.startsWith("mcp__kova__")
    ? rawName.slice("mcp__kova__".length)
    : rawName;
  const lower = normalized.toLowerCase();

  const direct = KNOWN_TOOL_META[lower];
  if (direct) return { ...direct, rawId: normalized };

  if (rawName.startsWith("mcp__")) {
    const parts = rawName.slice("mcp__".length).split("__");
    const server = parts[0] ?? "mcp";
    const method = parts.slice(1).join("_") || rawName;
    return {
      label: `${server} · ${method}`,
      rawId: normalized,
      icon: PlugIcon,
      tone: "mcp",
    };
  }

  if (/(bash|shell|exec|terminal|cmd|command)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: TerminalIcon, tone: "shell" };
  }
  if (/(write|edit|patch|create|save|update|delete|remove)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: PencilIcon, tone: "write" };
  }
  if (/(grep|search|find|query|lookup)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: SearchIcon, tone: "read" };
  }
  if (/(read|view|list|dir|file|cat|glob)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: FileTextIcon, tone: "read" };
  }
  if (/(web|http|url|fetch|browser|crawl|scrape)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: GlobeIcon, tone: "web" };
  }
  if (/(team)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: CrownIcon, tone: "team" };
  }
  if (/(task|todo|issue|ticket)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: ListTodoIcon, tone: "task" };
  }
  if (/(room|chat|message|channel|mail)/.test(lower)) {
    return { label: normalized, rawId: normalized, icon: MessagesSquareIcon, tone: "chat" };
  }

  return { label: normalized, rawId: normalized, icon: WrenchIcon, tone: "neutral" };
}

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.max(0, Math.round(durationMs))}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Extracts a concise 1-line summary from a tool's formatted input JSON/string
 * so users immediately see what command/file/scope a tool operated on before expanding.
 */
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
          return oneLine.length > 72 ? `${oneLine.slice(0, 72)}…` : oneLine;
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
        return combined.length > 72 ? `${combined.slice(0, 72)}…` : combined;
      }
    } catch {
      // Fall through to plain-text preview
    }
  }
  const oneLine = trimmed.replace(/\s+/g, " ");
  return oneLine.length > 72 ? `${oneLine.slice(0, 72)}…` : oneLine;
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
        "inline-flex size-5 items-center justify-center rounded border border-border/60 bg-background/85 text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground",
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
  const tone = TOOL_TONES[meta.tone];
  const IconComponent = meta.icon;
  const isRunning = tool.status === "running";
  const isError = tool.status === "error";
  const hasDetail = Boolean(tool.input?.trim() || tool.output?.trim());
  const [open, setOpen] = useState(false);
  const inputSummary = useMemo(() => summarizeToolInput(tool.input), [tool.input]);

  // Auto-expand failed tools that have output/error details so errors are immediately clear
  useEffect(() => {
    if (isError && hasDetail) {
      setOpen(true);
    }
  }, [isError, hasDetail]);

  return (
    <div
      className={cn(
        "rounded-lg border transition-colors",
        isError
          ? "border-destructive/35 bg-destructive/[0.04]"
          : isRunning
            ? "border-violet-500/30 bg-violet-500/[0.03]"
            : "border-border/70 bg-background/80"
      )}
    >
      <button
        type="button"
        disabled={!hasDetail}
        onClick={() => {
          if (hasDetail) setOpen((prev) => !prev);
        }}
        className={cn(
          "flex w-full min-w-0 items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11.5px] select-none",
          hasDetail ? "cursor-pointer hover:bg-muted/40" : "cursor-default"
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {hasDetail ? (
            <ChevronRightIcon
              aria-hidden="true"
              className={cn(
                "size-3 shrink-0 text-muted-foreground/70 transition-transform duration-150",
                open && "rotate-90 text-foreground/80"
              )}
            />
          ) : (
            <span aria-hidden="true" className="size-3 shrink-0" />
          )}

          <span
            aria-hidden="true"
            className={cn(
              "flex size-4.5 shrink-0 items-center justify-center rounded-md ring-1",
              isError
                ? "bg-destructive/15 text-destructive ring-destructive/30 dark:text-red-300"
                : tone.badge
            )}
          >
            <IconComponent className="size-2.5" />
          </span>

          <span title={meta.rawId} className="shrink-0 font-medium text-foreground/90">
            {meta.label}
          </span>

          {inputSummary ? (
            <span
              title={inputSummary}
              className="min-w-0 truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {inputSummary}
            </span>
          ) : meta.rawId !== meta.label ? (
            <span
              title={meta.rawId}
              className="min-w-0 truncate font-mono text-[10px] text-muted-foreground/65"
            >
              {meta.rawId}
            </span>
          ) : null}
        </span>

        <span className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
          {isRunning ? (
            <span className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-300">
              <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
              <span>执行中</span>
            </span>
          ) : isError ? (
            <span className="inline-flex items-center gap-0.5 font-medium text-destructive dark:text-red-300">
              <AlertCircleIcon aria-hidden="true" className="size-3" />
              <span>失败</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-muted-foreground/80">
              <CheckIcon
                aria-hidden="true"
                className="size-3 text-emerald-600 dark:text-emerald-400"
              />
              {typeof tool.durationMs === "number" && (
                <span className="font-mono text-[10px] tabular-nums">
                  {formatDurationMs(tool.durationMs)}
                </span>
              )}
            </span>
          )}
        </span>
      </button>

      {open && hasDetail && (
        <div className="space-y-2 border-t border-border/60 bg-muted/20 px-3 py-2">
          {meta.rawId !== meta.label && (
            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground/80">
              <span>工具标识</span>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground/80">
                {meta.rawId}
              </code>
            </div>
          )}
          {tool.input?.trim() && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  工具输入
                </span>
                <CopyMiniButton text={tool.input} label="复制工具输入" />
              </div>
              <pre className="max-h-44 overflow-auto rounded-md border border-border/60 bg-background/90 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-foreground/85">
                {tool.input}
              </pre>
            </div>
          )}

          {tool.output?.trim() && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  <span>{isError ? "错误输出" : "工具输出"}</span>
                  {tool.outputTruncated && (
                    <span className="rounded bg-amber-500/12 px-1 py-0.5 text-[9.5px] font-normal text-amber-700 normal-case dark:text-amber-300">
                      已截断预览
                    </span>
                  )}
                </span>
                <CopyMiniButton text={tool.output} label="复制工具输出" />
              </div>
              <pre
                className={cn(
                  "max-h-56 overflow-auto rounded-md border px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap",
                  isError
                    ? "border-destructive/30 bg-destructive/[0.05] text-destructive dark:text-red-300"
                    : "border-border/60 bg-background/90 text-foreground/80"
                )}
              >
                {tool.output}
              </pre>
            </div>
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
    <div className="group/think-seg relative pl-3">
      <span
        aria-hidden="true"
        className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-gradient-to-b from-violet-500/55 via-indigo-400/35 to-violet-400/15"
      />
      <div className="absolute top-0 right-0 opacity-0 transition-opacity group-hover/think-seg:opacity-100 focus-within:opacity-100">
        <CopyMiniButton text={text} label="复制思考片段" />
      </div>
      <div className="pr-6 text-[12px] leading-[1.65] tracking-[0.005em] break-words whitespace-pre-wrap text-muted-foreground">
        {text}
        {isActivelyRunning && (
          <span
            aria-hidden="true"
            className="ml-1 inline-block h-3.5 w-1.5 translate-y-0.5 rounded-[1px] bg-violet-500/80 motion-safe:animate-caret-blink dark:bg-violet-300/85"
          />
        )}
      </div>
    </div>
  );
}

/**
 * Unified chronological execution trace panel:
 * Renders interleaved `thinking → tool (expandable input/output) → thinking → ...`,
 * stays expanded while streaming before the final answer begins, and collapses cleanly
 * once the main body answer starts or finishes.
 */
export function ChatExecutionTrace({
  thinking,
  toolCalls,
  isStreaming = false,
  hasAnswer = false,
  className,
}: ChatExecutionTraceProps): ReactElement | null {
  const shouldReduceMotion = useReducedMotion();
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

  const thinkingSteps = useMemo(() => steps.filter((s) => s.kind === "thinking"), [steps]);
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

  const summaryParts: string[] = [];
  if (thinkingSteps.length > 0) {
    if (toolSteps.length === 0) {
      const totalChars = thinkingSteps.reduce((acc, s) => acc + (s.text?.length ?? 0), 0);
      summaryParts.push(`${totalChars} 字`);
    } else {
      summaryParts.push(`${thinkingSteps.length} 段思考`);
    }
  }
  if (toolSteps.length > 0) {
    summaryParts.push(`${toolSteps.length} 次工具调用`);
  }
  if (totalDurationMs !== undefined && !isInProcess) {
    summaryParts.push(formatDurationMs(totalDurationMs));
  }

  const headerTitle = isInProcess
    ? runningStep && runningStep.kind !== "thinking"
      ? `正在调用 · ${resolveToolMeta(runningStep.name).label}`
      : "正在思考与执行"
    : toolSteps.length > 0
      ? "执行过程"
      : "思考过程";

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "group/trace relative rounded-xl p-px transition-shadow duration-300",
        isInProcess
          ? "bg-gradient-to-r from-violet-500/35 via-indigo-400/25 to-sky-400/30 shadow-[0_2px_12px_-4px_rgba(124,58,237,0.2)]"
          : "bg-gradient-to-r from-violet-500/18 via-border/80 to-indigo-500/14",
        className
      )}
    >
      <Collapsible
        open={isOpen}
        onOpenChange={(nextOpen) => setUserOpen(nextOpen)}
        className={cn(
          "overflow-hidden rounded-[11px] backdrop-blur-xs transition-colors",
          isInProcess
            ? "bg-gradient-to-br from-violet-500/[0.05] via-background/96 to-sky-500/[0.03]"
            : "bg-gradient-to-br from-violet-500/[0.025] via-background/94 to-background/96"
        )}
      >
        <CollapsibleTrigger
          className={cn(
            "flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors select-none",
            "hover:bg-violet-500/[0.04] focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            <span
              className={cn(
                "relative flex size-5.5 shrink-0 items-center justify-center rounded-md ring-1 transition-colors",
                isInProcess
                  ? "bg-violet-500/15 text-violet-600 ring-violet-500/30 dark:bg-violet-400/15 dark:text-violet-300"
                  : "bg-violet-500/10 text-violet-600/85 ring-violet-500/20 dark:bg-violet-400/10 dark:text-violet-300/90"
              )}
            >
              {isInProcess ? (
                <BrainIcon aria-hidden="true" className="size-3.5" />
              ) : (
                <SparklesIcon aria-hidden="true" className="size-3" />
              )}
            </span>

            <span
              className={cn(
                "shrink-0 font-medium",
                isInProcess
                  ? "bg-gradient-to-r from-violet-600 via-sky-500 to-violet-600 bg-[length:200%_100%] bg-clip-text text-transparent motion-safe:animate-thinking-shimmer dark:from-violet-300 dark:via-sky-200 dark:to-violet-300"
                  : "text-foreground/85"
              )}
            >
              {headerTitle}
            </span>

            {summaryParts.length > 0 && (
              <span
                title={summaryParts.join(" · ")}
                className="min-w-0 truncate rounded-full bg-muted/75 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground/85 tabular-nums"
              >
                {summaryParts.join(" · ")}
              </span>
            )}

            {failedToolCount > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-destructive/12 px-1.5 py-0.5 text-[10px] font-medium text-destructive dark:text-red-300">
                <AlertCircleIcon aria-hidden="true" className="size-2.5" />
                {failedToolCount} 失败
              </span>
            )}
          </span>

          <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground/75">
            <span>{isOpen ? "收起" : "展开"}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 transition-transform duration-200",
                isOpen ? "rotate-180 text-violet-500 dark:text-violet-300" : "rotate-0"
              )}
            />
          </span>
        </CollapsibleTrigger>

        <CollapsiblePanel>
          <div className="border-t border-violet-500/12 bg-background/60 dark:bg-black/20">
            <div ref={scrollRef} className="max-h-[420px] space-y-2.5 overflow-y-auto px-3 py-2.5">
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
                      className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
                    >
                      {step.text}
                    </div>
                  ) : null;
                }
                return <ToolStepItem key={step.id} tool={step} />;
              })}
            </div>

            {steps.length >= 3 && (
              <div className="flex justify-end border-t border-border/50 px-3 py-1">
                <button
                  type="button"
                  onClick={() => setUserOpen(false)}
                  className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>收起执行过程</span>
                  <ChevronDownIcon aria-hidden="true" className="size-3 rotate-180" />
                </button>
              </div>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </motion.div>
  );
}
