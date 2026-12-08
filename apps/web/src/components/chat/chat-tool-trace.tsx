"use client";

import type { LucideIcon } from "lucide-react";
import {
  AlertCircleIcon,
  CheckIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PencilIcon,
  PlugIcon,
  SearchIcon,
  SendIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactElement } from "react";
import { cn } from "@/lib/utils";
import type { ToolCallTrace } from "@/types/workbench";

export interface ChatToolTraceListProps {
  toolCalls: ToolCallTrace[];
  className?: string;
}

type ToolToneKey =
  "workspace" | "chat" | "task" | "read" | "write" | "shell" | "web" | "mcp" | "neutral";

interface ToolToneStyle {
  badge: string;
  runningChip: string;
  settledChip: string;
  pulseDot: string;
  pingDot: string;
}

const TOOL_TONES: Record<ToolToneKey, ToolToneStyle> = {
  workspace: {
    badge:
      "bg-indigo-500/15 text-indigo-600 ring-indigo-500/25 dark:bg-indigo-400/15 dark:text-indigo-300 dark:ring-indigo-400/25",
    runningChip:
      "border-indigo-500/35 bg-indigo-500/[0.08] shadow-[0_1px_8px_-2px_rgba(99,102,241,0.22)]",
    settledChip: "border-indigo-500/20 bg-indigo-500/[0.04]",
    pulseDot: "bg-indigo-500 dark:bg-indigo-300",
    pingDot: "bg-indigo-400/75",
  },
  chat: {
    badge:
      "bg-blue-500/15 text-blue-600 ring-blue-500/25 dark:bg-blue-400/15 dark:text-blue-300 dark:ring-blue-400/25",
    runningChip:
      "border-blue-500/35 bg-blue-500/[0.08] shadow-[0_1px_8px_-2px_rgba(59,130,246,0.22)]",
    settledChip: "border-blue-500/20 bg-blue-500/[0.04]",
    pulseDot: "bg-blue-500 dark:bg-blue-300",
    pingDot: "bg-blue-400/75",
  },
  task: {
    badge:
      "bg-purple-500/15 text-purple-600 ring-purple-500/25 dark:bg-purple-400/15 dark:text-purple-300 dark:ring-purple-400/25",
    runningChip:
      "border-purple-500/35 bg-purple-500/[0.08] shadow-[0_1px_8px_-2px_rgba(168,85,247,0.22)]",
    settledChip: "border-purple-500/20 bg-purple-500/[0.04]",
    pulseDot: "bg-purple-500 dark:bg-purple-300",
    pingDot: "bg-purple-400/75",
  },
  read: {
    badge:
      "bg-sky-500/15 text-sky-600 ring-sky-500/25 dark:bg-sky-400/15 dark:text-sky-300 dark:ring-sky-400/25",
    runningChip:
      "border-sky-500/35 bg-sky-500/[0.08] shadow-[0_1px_8px_-2px_rgba(14,165,233,0.22)]",
    settledChip: "border-sky-500/20 bg-sky-500/[0.04]",
    pulseDot: "bg-sky-500 dark:bg-sky-300",
    pingDot: "bg-sky-400/75",
  },
  write: {
    badge:
      "bg-emerald-500/15 text-emerald-600 ring-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/25",
    runningChip:
      "border-emerald-500/35 bg-emerald-500/[0.08] shadow-[0_1px_8px_-2px_rgba(16,185,129,0.22)]",
    settledChip: "border-emerald-500/20 bg-emerald-500/[0.04]",
    pulseDot: "bg-emerald-500 dark:bg-emerald-300",
    pingDot: "bg-emerald-400/75",
  },
  shell: {
    badge:
      "bg-amber-500/15 text-amber-600 ring-amber-500/30 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/30",
    runningChip:
      "border-amber-500/40 bg-amber-500/[0.09] shadow-[0_1px_8px_-2px_rgba(245,158,11,0.24)]",
    settledChip: "border-amber-500/25 bg-amber-500/[0.045]",
    pulseDot: "bg-amber-500 dark:bg-amber-300",
    pingDot: "bg-amber-400/75",
  },
  web: {
    badge:
      "bg-rose-500/15 text-rose-600 ring-rose-500/25 dark:bg-rose-400/15 dark:text-rose-300 dark:ring-rose-400/25",
    runningChip:
      "border-rose-500/35 bg-rose-500/[0.08] shadow-[0_1px_8px_-2px_rgba(244,63,94,0.22)]",
    settledChip: "border-rose-500/20 bg-rose-500/[0.04]",
    pulseDot: "bg-rose-500 dark:bg-rose-300",
    pingDot: "bg-rose-400/75",
  },
  mcp: {
    badge:
      "bg-teal-500/15 text-teal-600 ring-teal-500/25 dark:bg-teal-400/15 dark:text-teal-300 dark:ring-teal-400/25",
    runningChip:
      "border-teal-500/35 bg-teal-500/[0.08] shadow-[0_1px_8px_-2px_rgba(20,184,166,0.22)]",
    settledChip: "border-teal-500/20 bg-teal-500/[0.04]",
    pulseDot: "bg-teal-500 dark:bg-teal-300",
    pingDot: "bg-teal-400/75",
  },
  neutral: {
    badge: "bg-muted text-muted-foreground ring-border/70",
    runningChip: "border-foreground/20 bg-muted/70 shadow-xs",
    settledChip: "border-border/75 bg-background/85",
    pulseDot: "bg-amber-500 dark:bg-amber-300",
    pingDot: "bg-amber-400/75",
  },
};

interface ResolvedToolMeta {
  label: string;
  icon: LucideIcon;
  tone: ToolToneKey;
}

const KNOWN_TOOL_META: Record<string, ResolvedToolMeta> = {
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
  bash: {
    label: "执行终端命令",
    icon: TerminalIcon,
    tone: "shell",
  },
  run_command: {
    label: "执行命令",
    icon: TerminalIcon,
    tone: "shell",
  },
  read: {
    label: "读取文件",
    icon: FileTextIcon,
    tone: "read",
  },
  read_file: {
    label: "读取文件",
    icon: FileTextIcon,
    tone: "read",
  },
  grep: {
    label: "搜索代码",
    icon: SearchIcon,
    tone: "read",
  },
  find: {
    label: "查找文件",
    icon: SearchIcon,
    tone: "read",
  },
  glob: {
    label: "匹配文件",
    icon: SearchIcon,
    tone: "read",
  },
  ls: {
    label: "列出目录",
    icon: FolderOpenIcon,
    tone: "read",
  },
  write: {
    label: "写入文件",
    icon: PencilIcon,
    tone: "write",
  },
  write_file: {
    label: "写入文件",
    icon: PencilIcon,
    tone: "write",
  },
  edit: {
    label: "编辑文件",
    icon: PencilIcon,
    tone: "write",
  },
  edit_file: {
    label: "编辑文件",
    icon: PencilIcon,
    tone: "write",
  },
  multiedit: {
    label: "批量编辑",
    icon: PencilIcon,
    tone: "write",
  },
  web_search: {
    label: "联网搜索",
    icon: GlobeIcon,
    tone: "web",
  },
  search_web: {
    label: "联网搜索",
    icon: GlobeIcon,
    tone: "web",
  },
  web_fetch: {
    label: "抓取网页",
    icon: GlobeIcon,
    tone: "web",
  },
  fetch: {
    label: "请求网页",
    icon: GlobeIcon,
    tone: "web",
  },
};

function resolveToolMeta(rawName: string): ResolvedToolMeta {
  const normalized = rawName.startsWith("mcp__kova__")
    ? rawName.slice("mcp__kova__".length)
    : rawName;
  const lower = normalized.toLowerCase();

  const direct = KNOWN_TOOL_META[lower];
  if (direct) return direct;

  if (rawName.startsWith("mcp__")) {
    const parts = rawName.slice("mcp__".length).split("__");
    const server = parts[0] ?? "mcp";
    const method = parts.slice(1).join("_") || rawName;
    return {
      label: `${server} · ${method}`,
      icon: PlugIcon,
      tone: "mcp",
    };
  }

  if (/(bash|shell|exec|terminal|cmd|command)/.test(lower)) {
    return { label: normalized, icon: TerminalIcon, tone: "shell" };
  }
  if (/(write|edit|patch|create|save|update|delete|remove)/.test(lower)) {
    return { label: normalized, icon: PencilIcon, tone: "write" };
  }
  if (/(grep|search|find|query|lookup)/.test(lower)) {
    return { label: normalized, icon: SearchIcon, tone: "read" };
  }
  if (/(read|view|list|dir|file|cat|glob)/.test(lower)) {
    return { label: normalized, icon: FileTextIcon, tone: "read" };
  }
  if (/(web|http|url|fetch|browser|crawl|scrape)/.test(lower)) {
    return { label: normalized, icon: GlobeIcon, tone: "web" };
  }
  if (/(task|todo|issue|ticket)/.test(lower)) {
    return { label: normalized, icon: ListTodoIcon, tone: "task" };
  }
  if (/(room|chat|message|channel|mail)/.test(lower)) {
    return { label: normalized, icon: MessagesSquareIcon, tone: "chat" };
  }

  return { label: normalized, icon: WrenchIcon, tone: "neutral" };
}

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.max(0, Math.round(durationMs))}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

export function ChatToolTraceList({
  toolCalls,
  className,
}: ChatToolTraceListProps): ReactElement | null {
  const shouldReduceMotion = useReducedMotion();

  if (toolCalls.length === 0) return null;

  return (
    <div className={cn("mb-2 flex flex-wrap items-center gap-1.5", className)}>
      <AnimatePresence initial={false}>
        {toolCalls.map((tool) => {
          const meta = resolveToolMeta(tool.name);
          const tone = TOOL_TONES[meta.tone];
          const IconComponent = meta.icon;
          const isRunning = tool.status === "running";
          const isError = tool.status === "error";

          return (
            <motion.span
              key={tool.id}
              title={tool.name}
              initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.92, y: 4 }}
              animate={
                shouldReduceMotion
                  ? { opacity: 1 }
                  : isError
                    ? { opacity: 1, scale: 1, y: 0, x: [0, -3, 3, -1.5, 0] }
                    : { opacity: 1, scale: 1, y: 0 }
              }
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
              transition={{ type: "spring", stiffness: 420, damping: 28 }}
              className={cn(
                "relative inline-flex items-center gap-1.5 overflow-hidden rounded-lg border px-2 py-1 text-[11.5px] transition-colors",
                isError
                  ? "border-destructive/40 bg-destructive/[0.08] text-destructive dark:text-red-300"
                  : isRunning
                    ? tone.runningChip
                    : cn(tone.settledChip, "hover:bg-background/95")
              )}
            >
              {isRunning && !shouldReduceMotion && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
                >
                  <span className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent motion-safe:animate-tool-sweep dark:via-white/10" />
                </span>
              )}

              <motion.span
                aria-hidden="true"
                className={cn(
                  "relative flex size-4.5 shrink-0 items-center justify-center rounded-md ring-1",
                  isError
                    ? "bg-destructive/15 text-destructive ring-destructive/30 dark:text-red-300"
                    : tone.badge
                )}
                animate={
                  isRunning && !shouldReduceMotion
                    ? {
                        rotate: [0, -8, 8, -4, 0],
                        scale: [1, 1.08, 1],
                      }
                    : { rotate: 0, scale: 1 }
                }
                transition={
                  isRunning && !shouldReduceMotion
                    ? {
                        duration: 1.4,
                        repeat: Infinity,
                        ease: "easeInOut",
                      }
                    : { duration: 0.18 }
                }
              >
                <IconComponent className="size-3" />
              </motion.span>

              <span className="relative font-medium text-foreground/90">{meta.label}</span>

              {isRunning ? (
                <span
                  aria-label="执行中"
                  className="relative ml-0.5 flex size-2 shrink-0 items-center justify-center"
                >
                  {!shouldReduceMotion && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute inline-flex size-full animate-ping rounded-full opacity-75 motion-reduce:hidden",
                        tone.pingDot
                      )}
                    />
                  )}
                  <span
                    aria-hidden="true"
                    className={cn("relative inline-flex size-1.5 rounded-full", tone.pulseDot)}
                  />
                </span>
              ) : isError ? (
                <span className="relative inline-flex items-center gap-0.5 text-[10.5px] font-medium text-destructive dark:text-red-300">
                  <AlertCircleIcon aria-hidden="true" className="size-3" />
                  <span>失败</span>
                </span>
              ) : (
                <span className="relative inline-flex items-center gap-1 text-[10.5px] text-muted-foreground/80">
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
            </motion.span>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
