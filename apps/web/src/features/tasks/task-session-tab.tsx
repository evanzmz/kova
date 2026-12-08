"use client";

import {
  ArrowLeftIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudIcon,
  FolderOpenIcon,
  LaptopIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
} from "lucide-react";
import { Fragment, type ReactElement, useEffect, useMemo, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatDatePill } from "@/components/chat/chat-date-pill";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatThinkingBlock } from "@/components/chat/chat-thinking-block";
import { ChatToolTraceList } from "@/components/chat/chat-tool-trace";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "@/components/ui/select";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { PromptStatusBanners } from "@/features/prompt-bar/prompt-status-banners";
import { cn } from "@/lib/utils";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
  ThinkingLevel,
} from "@kova/protocol";
import type { StreamingDraftState, UpdateTaskPatch } from "@/stores/workbench-store";
import {
  TASK_COLUMNS,
  TASK_STATUS_LABEL,
  type ChatMessageItem,
  type PiRuntimeInfo,
  type RuntimeMachineItem,
  type SettingsSection,
  type TaskItem,
  type TaskSession,
  type TaskStatus,
} from "@/types/workbench";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { TaskPriorityTooltipIcon } from "./task-priority-badge";
import { TaskStatusIcon } from "./task-status-icon";
import { formatDatePillLabel, formatMessageTime, getDayKey } from "@/lib/time-utils";

interface TaskSessionTabProps {
  task: TaskItem;
  session: TaskSession;
  streaming: StreamingDraftState | null;
  errorBanner: string | null;
  commandNotice: { tone: "info" | "error"; text: string } | null;
  piInfo: PiRuntimeInfo | null;
  runtimeMachines: RuntimeMachineItem[];
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  draft: ComposerValue;
  onDraftChange: (value: ComposerValue) => void;
  onBackToTask: () => void;
  onUpdateTask: (patch: UpdateTaskPatch) => Promise<void>;
  onChangeRuntime: (runtimeId: string | null) => Promise<void>;
  onSelectModelAndThinking: (patch: {
    providerId: string | null;
    modelId: string | null;
    thinkingLevel?: ThinkingLevel;
  }) => void;
  onToggleConnector: (connectorId: string, enabled: boolean) => void;
  onRunPiCommand: (
    command: "compact" | "session",
    customInstructions?: string
  ) => void | Promise<void>;
  onDismissNotice: () => void;
  onOpenSettingsTab: (section?: SettingsSection) => void;
  onCreateNewSession: () => Promise<void>;
  onSendMessage: (content: string, attachmentFileIds?: string[]) => Promise<void>;
  onAbortStreaming: () => void;
  onSaveSnippetAsset: (message: ChatMessageItem) => Promise<boolean>;
}

const STARTER_PROMPTS = [
  {
    label: "分析任务并拆解步骤",
    prompt: "请先分析这个任务的目标、关键边界和潜在风险，并给出清晰的执行步骤拆解。",
  },
  {
    label: "排查当前代码库现状",
    prompt: "请结合当前项目代码库现状，找出与此任务相关的核心文件，并给出具体实现方案。",
  },
  {
    label: "直接开始执行并交付",
    prompt: "请围绕这个任务直接开始执行推进，并在完成后总结关键改动与产出结果。",
  },
] as const;

export function TaskSessionTab({
  task,
  session,
  streaming,
  errorBanner,
  commandNotice,
  piInfo,
  runtimeMachines,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  draft,
  onDraftChange,
  onBackToTask,
  onUpdateTask,
  onChangeRuntime,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onDismissNotice,
  onOpenSettingsTab,
  onCreateNewSession,
  onSendMessage,
  onAbortStreaming,
  onSaveSnippetAsset,
}: TaskSessionTabProps): ReactElement {
  const [contextExpanded, setContextExpanded] = useState(session.messages.length === 0);
  const [creatingSession, setCreatingSession] = useState(false);
  const [savingMessageId, setSavingMessageId] = useState<string | null>(null);
  const [savedMessageIds, setSavedMessageIds] = useState<Record<string, boolean>>({});

  const isBusy = Boolean(streaming);
  const messages = session.messages ?? [];
  const assetsCount = (task.assets ?? []).length;

  const runtimeOptions = useMemo(() => {
    const cloudHarness = runtimeMachines.find((m) => m.kind === "cloud-sandbox");
    const cloudState =
      cloudHarness?.sandboxState ?? (cloudHarness?.status === "online" ? "running" : "standby");
    const options: Array<{
      value: string;
      label: string;
      subLabel: string;
      kind: "cloud" | "local";
      brandHint: string | null;
      online: boolean;
    }> = [
      {
        value: "__cloud__",
        label: "云端 Harness",
        subLabel:
          cloudState === "running"
            ? "运行中"
            : cloudState === "starting"
              ? "启动中"
              : "待命 · 自动拉起",
        kind: "cloud",
        brandHint: null,
        online: cloudState === "running",
      },
    ];

    for (const machine of runtimeMachines) {
      if (machine.kind !== "local") continue;
      for (const rt of machine.runtimes) {
        options.push({
          value: rt.id,
          label: `${rt.displayName} (${machine.name})`,
          subLabel: machine.status === "online" ? "本地在线" : "本地离线",
          kind: "local",
          brandHint:
            rt.provider === "codex" ? "codex" : rt.provider === "claude" ? "claude-code" : "pi",
          online: machine.status === "online",
        });
      }
    }
    return options;
  }, [runtimeMachines]);

  const selectedRuntimeValue = useMemo(() => {
    if (!session.runtimeId) return "__cloud__";
    return runtimeOptions.some((o) => o.value === session.runtimeId)
      ? session.runtimeId
      : "__cloud__";
  }, [session.runtimeId, runtimeOptions]);

  const activeRuntimeOption =
    runtimeOptions.find((o) => o.value === selectedRuntimeValue) ?? runtimeOptions[0];
  const brandHint =
    activeRuntimeOption?.brandHint ?? session.modelLabel ?? piInfo?.provider ?? piInfo?.model;

  const layoutKey = `${session.id}:${messages.length}:${streaming?.content.length ?? 0}:${streaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: messages.length + (streaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  const handleSendPrompt = (text: string, attachments: MessageAttachment[] = []): Promise<void> => {
    scroll.scrollToLatest();
    return onSendMessage(
      text,
      attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined
    );
  };

  const handleQuickPrompt = (prompt: string): void => {
    if (isBusy) return;
    setContextExpanded(false);
    scroll.scrollToLatest();
    void onSendMessage(prompt);
  };

  const handleCreateSession = async (): Promise<void> => {
    if (creatingSession) return;
    setCreatingSession(true);
    try {
      await onCreateNewSession();
    } finally {
      setCreatingSession(false);
    }
  };

  const handleSaveAsset = async (message: ChatMessageItem): Promise<void> => {
    if (savingMessageId === message.id || savedMessageIds[message.id]) return;
    setSavingMessageId(message.id);
    try {
      const ok = await onSaveSnippetAsset(message);
      if (ok) {
        setSavedMessageIds((prev) => ({ ...prev, [message.id]: true }));
      }
    } finally {
      setSavingMessageId(null);
    }
  };

  return (
    <section
      aria-label={`任务私聊会话 ${task.code} ${session.title}`}
      className="flex h-full min-w-0 flex-1 flex-col bg-popover"
    >
      {/* Top Session Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={onBackToTask}
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            <span>返回 {task.code} 详情</span>
          </Button>

          <span className="h-3.5 w-px shrink-0 bg-border" />

          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            <PlayIcon aria-hidden="true" className="size-3 fill-current" />
          </span>

          <h1 className="truncate text-sm font-semibold text-foreground">
            <span className="font-mono text-xs font-medium text-muted-foreground">{task.code}</span>
            <span className="mx-1.5 text-muted-foreground/50">·</span>
            <span>{session.title}</span>
          </h1>

          <Select
            disabled={isBusy}
            value={selectedRuntimeValue}
            onValueChange={(value) => {
              if (!value) return;
              void onChangeRuntime(value === "__cloud__" ? null : value);
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="选择执行运行时"
              title="切换云端默认或已连接的本地 AI CLI"
              className="hidden h-7 w-[196px] min-w-0 border-border/70 bg-background text-xs shadow-none sm:inline-flex"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {activeRuntimeOption?.kind === "cloud" ? (
                  <CloudIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/80" />
                ) : (
                  <ProductBrandIcon hint={activeRuntimeOption?.brandHint} className="size-3.5" />
                )}
                <span className="truncate">{activeRuntimeOption?.label}</span>
              </span>
            </SelectTrigger>
            <SelectPopup className="w-[260px]">
              {runtimeOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  <span className="flex w-full items-center gap-2">
                    {opt.kind === "cloud" ? (
                      <CloudIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-foreground/80"
                      />
                    ) : (
                      <ProductBrandIcon hint={opt.brandHint} className="size-3.5 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                    {opt.kind === "cloud" ? (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 text-[10px]",
                          opt.online ? "text-emerald-600" : "text-muted-foreground"
                        )}
                      >
                        {opt.subLabel}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 text-[10px]",
                          opt.online ? "text-emerald-600" : "text-muted-foreground"
                        )}
                      >
                        <LaptopIcon aria-hidden="true" className="size-3" />
                        {opt.online ? "在线" : "离线"}
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Select
            value={task.status}
            onValueChange={(value) => {
              if (value) void onUpdateTask({ status: value as TaskStatus });
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="切换任务状态"
              className="h-7 w-[112px] min-w-0 border-border/70 bg-background text-xs shadow-none"
            >
              <span className="flex items-center gap-1.5 truncate">
                <TaskStatusIcon status={task.status} className="size-3.5" />
                <span className="truncate">{TASK_STATUS_LABEL[task.status]}</span>
              </span>
            </SelectTrigger>
            <SelectPopup>
              {TASK_COLUMNS.map((col) => (
                <SelectItem key={col.status} value={col.status}>
                  <span className="flex items-center gap-2">
                    <TaskStatusIcon status={col.status} className="size-3.5" />
                    <span>{col.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="hidden h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground md:inline-flex"
            onClick={onBackToTask}
            title="前往任务详情查看历史会话与产出资产"
          >
            <FolderOpenIcon aria-hidden="true" className="size-3.5" />
            <span>资产 {assetsCount}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={creatingSession}
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() => void handleCreateSession()}
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            <span>新建会话</span>
          </Button>
        </div>
      </header>

      {/* Collapsible Task Context Strip */}
      <div className="shrink-0 border-b bg-muted/25 px-4 py-2">
        <div className="mx-auto w-full max-w-3xl">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setContextExpanded((prev) => !prev)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs transition-colors hover:text-foreground"
            >
              {contextExpanded ? (
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              ) : (
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground">
                任务上下文
              </span>
              <span className="truncate font-medium text-foreground">{task.title}</span>
            </button>

            <div className="flex shrink-0 items-center gap-2">
              <TaskPriorityTooltipIcon priority={task.priority ?? "medium"} />
              {task.dueDate && (
                <span className="hidden items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
                  <CalendarIcon aria-hidden="true" className="size-3" />
                  <span className="tabular-nums">{task.dueDate}</span>
                </span>
              )}
            </div>
          </div>

          {contextExpanded && (
            <p className="mt-1.5 pl-5.5 text-xs leading-relaxed text-muted-foreground">
              {task.description?.trim() ||
                "暂无任务描述，可直接在下方与 Pi AI 明确实现目标与细节。"}
            </p>
          )}
        </div>
      </div>

      {/* Private Working Conversation Feed */}
      <ChatConversation
        scroll={scroll}
        label={`${task.code} ${session.title} 对话记录`}
        jumpLabel="跳到最新消息"
        contentClassName="px-5 pb-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col pt-4">
          {messages.length === 0 && !streaming && (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <div className="mb-3.5 flex size-11 items-center justify-center rounded-2xl border bg-background shadow-xs">
                <ProductBrandIcon hint={brandHint} className="size-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                已进入 {task.code} · {session.title}
              </p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                这里是人与 Pi AI 专注推进该任务的私聊执行空间。首条消息会自动注入任务上下文，AI
                修改的文件和保存的片段会自动沉淀到任务右侧的「产出资产」中。
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {STARTER_PROMPTS.map((item) => (
                  <Button
                    key={item.label}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 rounded-full bg-background px-3 text-xs font-normal text-foreground shadow-none hover:bg-accent"
                    onClick={() => handleQuickPrompt(item.prompt)}
                  >
                    <SparklesIcon aria-hidden="true" className="size-3 text-violet-500" />
                    <span>{item.label}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message, index) => {
            const prev = index > 0 ? messages[index - 1] : null;
            const next = index < messages.length - 1 ? messages[index + 1] : null;
            const currentDay = getDayKey(message.createdAt);
            const prevDay = prev ? getDayKey(prev.createdAt) : null;
            const showDatePill = currentDay !== prevDay;

            const isOutgoing = message.senderKind === "human";
            const groupedWithPrev =
              !showDatePill && prev !== null && prev.senderId === message.senderId;
            const isLastInGroup =
              next === null ||
              next.senderId !== message.senderId ||
              getDayKey(next.createdAt) !== currentDay;

            const isSaved = Boolean(savedMessageIds[message.id]);
            const isSaving = savingMessageId === message.id;

            return (
              <Fragment key={message.id}>
                {showDatePill && (
                  <div className={cn("mb-4", index > 0 && "mt-5")}>
                    <ChatDatePill>{formatDatePillLabel(message.createdAt)}</ChatDatePill>
                  </div>
                )}

                <div className={cn(showDatePill ? "" : groupedWithPrev ? "pt-1" : "pt-3.5")}>
                  <ChatMessage
                    side={isOutgoing ? "outgoing" : "incoming"}
                    grouped={groupedWithPrev}
                    author={
                      !isOutgoing ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span>{message.senderName}</span>
                          {message.modelLabel && (
                            <span className="font-mono text-[10px] font-normal text-muted-foreground/80">
                              {message.modelLabel}
                            </span>
                          )}
                        </span>
                      ) : undefined
                    }
                    avatar={
                      !isOutgoing ? (
                        <Avatar aria-hidden="true" className="size-7">
                          <AvatarFallback className="bg-violet-500/15 text-[11px] font-semibold text-violet-700 dark:bg-violet-400/20 dark:text-violet-200">
                            Pi
                          </AvatarFallback>
                        </Avatar>
                      ) : undefined
                    }
                    footer={
                      !isOutgoing ? (
                        <div className="mt-1 flex items-center gap-2.5 text-[11px] text-muted-foreground">
                          <span>{formatMessageTime(message.createdAt)}</span>
                          <button
                            type="button"
                            disabled={isSaving || isSaved}
                            onClick={() => void handleSaveAsset(message)}
                            className={cn(
                              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors",
                              isSaved
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-muted-foreground hover:bg-accent hover:text-foreground"
                            )}
                          >
                            {isSaved ? (
                              <>
                                <BookmarkCheckIcon aria-hidden="true" className="size-3" />
                                <span>已存入资产</span>
                              </>
                            ) : (
                              <>
                                <BookmarkPlusIcon aria-hidden="true" className="size-3" />
                                <span>{isSaving ? "保存中..." : "存为资产"}</span>
                              </>
                            )}
                          </button>
                        </div>
                      ) : isLastInGroup ? (
                        <span className="text-[11px] text-muted-foreground">
                          {formatMessageTime(message.createdAt)}
                        </span>
                      ) : undefined
                    }
                  >
                    <div className="space-y-2">
                      {message.thinking && <ChatThinkingBlock thinking={message.thinking} />}
                      {message.toolCalls && message.toolCalls.length > 0 && (
                        <ChatToolTraceList toolCalls={message.toolCalls} />
                      )}
                      {message.content && <ChatMessageText text={message.content} />}
                      {message.attachments && message.attachments.length > 0 && (
                        <MessageAttachments
                          attachments={message.attachments}
                          align={isOutgoing ? "end" : "start"}
                        />
                      )}
                    </div>
                  </ChatMessage>
                </div>
              </Fragment>
            );
          })}

          {streaming && (
            <div className="pt-3.5">
              {streaming.content || streaming.thinking || streaming.toolCalls.length > 0 ? (
                <ChatMessage
                  side="incoming"
                  author={
                    <span className="inline-flex items-center gap-1.5">
                      <span>{streaming.agentName}</span>
                      {streaming.modelLabel && (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground/80">
                          {streaming.modelLabel}
                        </span>
                      )}
                    </span>
                  }
                  avatar={
                    <Avatar aria-hidden="true" className="size-7">
                      <AvatarFallback className="bg-violet-500/15 text-[11px] font-semibold text-violet-700 dark:bg-violet-400/20 dark:text-violet-200">
                        Pi
                      </AvatarFallback>
                    </Avatar>
                  }
                >
                  <div className="space-y-2">
                    <ChatThinkingBlock
                      thinking={streaming.thinking}
                      isStreaming
                      hasAnswer={Boolean(streaming.content)}
                    />
                    <ChatToolTraceList toolCalls={streaming.toolCalls} />
                    {streaming.content ? (
                      <ChatMessageText text={streaming.content} />
                    ) : streaming.toolCalls.length > 0 ? (
                      <p className="m-0 text-sm text-muted-foreground">正在执行工具并整理回复...</p>
                    ) : null}
                  </div>
                </ChatMessage>
              ) : (
                <ChatTypingIndicator
                  label={`${streaming.agentName} 正在分析任务并思考...`}
                  visible
                />
              )}
            </div>
          )}
        </div>
      </ChatConversation>

      {/* Command Notice / Error Banner */}
      <PromptStatusBanners
        commandNotice={commandNotice}
        onDismissNotice={onDismissNotice}
        errorBanner={errorBanner}
      />

      {/* Bottom Unified Prompt Bar */}
      <div className="shrink-0 px-5 pt-1 pb-4">
        <div className="mx-auto w-full max-w-3xl">
          <AgentPromptBar
            surface="task_session"
            workspaceId={session.workspaceId}
            uploadContext={{ taskId: task.id, sessionId: session.id }}
            placeholder={`围绕 ${task.code}「${task.title}」下达执行指令（支持拖拽/粘贴附件或 / 命令）…`}
            draft={draft}
            onDraftChange={onDraftChange}
            onSend={(text, _value, attachments: MessageAttachment[]) =>
              handleSendPrompt(text, attachments)
            }
            isBusy={isBusy}
            onAbort={onAbortStreaming}
            providers={providers}
            prefs={prefs}
            enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
            contextUsage={contextUsage}
            localRuntimeLabel={
              activeRuntimeOption?.kind === "local" ? activeRuntimeOption.label : null
            }
            localRuntimeBrandHint={brandHint}
            onSelectModelAndThinking={onSelectModelAndThinking}
            onToggleConnector={onToggleConnector}
            onRunPiCommand={onRunPiCommand}
            onOpenSettings={(section) => onOpenSettingsTab(section)}
          />
        </div>
      </div>
    </section>
  );
}
