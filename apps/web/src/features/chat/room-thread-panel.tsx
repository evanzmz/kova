"use client";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CircleIcon,
  CrownIcon,
  EyeIcon,
  Loader2Icon,
  SendIcon,
  Share2Icon,
  SparklesIcon,
  SquareIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatThinkingBlock } from "@/components/chat/chat-thinking-block";
import { ChatToolTraceList } from "@/components/chat/chat-tool-trace";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { Textarea } from "@/components/ui/textarea";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { formatMessageTime } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
  ThinkingLevel,
} from "@kova/protocol";
import type {
  Room,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  SettingsSection,
} from "@/types/workbench";

interface RoomThreadPanelProps {
  room: Room;
  thread: RoomThreadItem;
  teamTasks: RoomTeamTaskItem[];
  messages: RoomThreadMessageItem[];
  streaming: StreamingDraftState | null;
  streamingByTeamTask: Record<string, StreamingDraftState>;
  errorBanner: string | null;
  errorByTeamTask: Record<string, string | null>;
  currentUserId?: string;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  draft: ComposerValue;
  onDraftChange: (value: ComposerValue) => void;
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
  onSendMessage: (content: string, attachmentFileIds?: string[]) => Promise<void>;
  onAbortStreaming: () => void;
  onPreviewShare: () => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onPublishShare: (content: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab: (section?: SettingsSection) => void;
  onJumpToTriggerMessage: (messageId: string) => void;
  onClose: () => void;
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

function getTeamPhaseLabel(thread: RoomThreadItem, tasks: RoomTeamTaskItem[]): string {
  const completed = tasks.filter((t) => t.status === "completed").length;
  const effectiveTotal = tasks.filter((t) => t.status !== "cancelled").length;
  if (thread.teamPhase === "planning") return "拆解分工中";
  if (thread.teamPhase === "executing") {
    return effectiveTotal > 0 ? `并行协作 ${completed}/${effectiveTotal}` : "并行协作中";
  }
  if (thread.teamPhase === "reviewing") return "队长验收汇总";
  if (thread.teamPhase === "waiting_human") return "等待人工处理";
  if (thread.status === "completed") return "已完成";
  if (thread.status === "failed") return "异常中断";
  if (thread.status === "cancelled") return "已停止";
  return "执行中";
}

function getTaskStatusBadge(status: RoomTeamTaskItem["status"], isStreaming: boolean) {
  if (isStreaming || status === "running") {
    return (
      <Badge variant="info" size="sm" className="h-4 shrink-0 gap-1 px-1.5 text-[9.5px]">
        <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
        执行中
      </Badge>
    );
  }
  if (status === "queued") {
    return (
      <Badge variant="info" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        排队中
      </Badge>
    );
  }
  if (status === "completed") {
    return (
      <Badge variant="success" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        已完成
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="error" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        失败
      </Badge>
    );
  }
  if (status === "blocked") {
    return (
      <Badge variant="warning" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        前置受阻
      </Badge>
    );
  }
  if (status === "cancelled") {
    return (
      <Badge variant="secondary" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        已取消
      </Badge>
    );
  }
  return (
    <Badge variant="outline" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
      待解锁
    </Badge>
  );
}

export function RoomThreadPanel({
  room,
  thread,
  teamTasks,
  messages,
  streaming,
  streamingByTeamTask,
  errorBanner,
  errorByTeamTask,
  currentUserId,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  draft,
  onDraftChange,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onSendMessage,
  onAbortStreaming,
  onPreviewShare,
  onPublishShare,
  onOpenSettingsTab,
  onJumpToTriggerMessage,
  onClose,
}: RoomThreadPanelProps): ReactElement {
  const isTeam = thread.kind === "team";
  const [selectedView, setSelectedView] = useState<"captain" | string>("captain");
  const [shareOpen, setShareOpen] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [shareDraft, setShareDraft] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [shareNotice, setShareNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null
  );

  const selectedTask = useMemo(() => {
    if (!isTeam || selectedView === "captain") return null;
    return teamTasks.find((t) => t.id === selectedView) ?? null;
  }, [isTeam, selectedView, teamTasks]);

  const visibleMessages = useMemo(() => {
    if (!isTeam) return messages;
    if (!selectedTask) {
      return messages.filter((m) => !m.teamTaskId);
    }
    return messages.filter((m) => m.teamTaskId === selectedTask.id);
  }, [isTeam, messages, selectedTask]);

  const activeStreaming = selectedTask ? (streamingByTeamTask[selectedTask.id] ?? null) : streaming;
  const activeErrorBanner = selectedTask ? (errorByTeamTask[selectedTask.id] ?? null) : errorBanner;

  const anyWorkerRunning = useMemo(
    () =>
      teamTasks.some(
        (t) => t.status === "running" || t.status === "queued" || Boolean(streamingByTeamTask[t.id])
      ),
    [teamTasks, streamingByTeamTask]
  );

  const isTeamBusy =
    thread.status === "running" || Boolean(streaming) || (isTeam && anyWorkerRunning);
  const isCaptainBusy = Boolean(streaming);

  const isComposerBusy = isTeam ? isCaptainBusy : thread.status === "running" || Boolean(streaming);

  const isRuntimeAgent = selectedTask
    ? selectedTask.assigneeSource === "runtime"
    : thread.agentSource === "runtime";

  const layoutKey = `${thread.id}:${selectedView}:${visibleMessages.length}:${activeStreaming?.content.length ?? 0}:${activeStreaming?.thinking?.length ?? 0}:${activeStreaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: visibleMessages.length + (activeStreaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id, selectedView]);

  const handleOpenShare = async (): Promise<void> => {
    setShareOpen(true);
    setShareNotice(null);
    setLoadingPreview(true);
    try {
      const res = await onPreviewShare();
      if (res.ok && typeof res.summary === "string") {
        setShareDraft(res.summary);
      } else {
        setShareNotice({ tone: "error", text: res.error ?? "生成总结失败，可直接手动填写" });
      }
    } finally {
      setLoadingPreview(false);
    }
  };

  const handlePublishShare = async (): Promise<void> => {
    if (!shareDraft.trim() || publishing) return;
    setPublishing(true);
    setShareNotice(null);
    try {
      const res = await onPublishShare(shareDraft.trim());
      if (res.ok) {
        setShareOpen(false);
        setShareNotice({ tone: "ok", text: "总结已分享到群聊" });
      } else {
        setShareNotice({ tone: "error", text: res.error ?? "分享失败" });
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleSend = (text: string, _val: ComposerValue, attachments: MessageAttachment[]) => {
    if (selectedTask) return;
    scroll.scrollToLatest();
    const fileIds = attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined;
    return onSendMessage(text, fileIds);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          {isTeam ? (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white">
              <UsersIcon aria-hidden="true" className="size-3.5" />
            </span>
          ) : thread.agentSource === "runtime" ? (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background">
              <ProductBrandIcon hint={thread.brandHint} className="size-4" />
            </span>
          ) : (
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-lg text-[10.5px] font-semibold",
                getToneClass(thread.avatarTone)
              )}
            >
              {(thread.avatarText || thread.agentName).slice(0, 2)}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-xs font-semibold text-foreground">{thread.title}</h2>
              {isTeamBusy ? (
                <Badge variant="info" size="sm" className="h-4 shrink-0 gap-1 px-1.5 text-[9.5px]">
                  <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
                  {isTeam ? getTeamPhaseLabel(thread, teamTasks) : "执行中"}
                </Badge>
              ) : thread.status === "failed" || thread.teamPhase === "waiting_human" ? (
                <Badge variant="error" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  {thread.teamPhase === "waiting_human" ? "需人工处理" : "失败"}
                </Badge>
              ) : thread.sharedMessageId ? (
                <Badge variant="secondary" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  已分享
                </Badge>
              ) : (
                <Badge variant="success" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  已完成
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span className="truncate">
                {isTeam
                  ? `队长 Kova · ${(thread.teamMembers ?? []).map((m) => m.name).join(" / ")}`
                  : thread.agentName}
              </span>
              <span>·</span>
              <button
                type="button"
                onClick={() => onJumpToTriggerMessage(thread.triggerMessageId)}
                className="shrink-0 hover:text-foreground hover:underline"
              >
                定位原消息
              </button>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isTeam && isTeamBusy && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onAbortStreaming}
              className="h-7 gap-1 px-2 text-[11px] text-destructive hover:text-destructive"
              title="停止整个 Agent Team 协作"
            >
              <SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
              <span>停止</span>
            </Button>
          )}
          <Button
            type="button"
            variant={
              thread.status === "completed" && !thread.sharedMessageId ? "default" : "outline"
            }
            size="xs"
            disabled={isTeamBusy || messages.length === 0}
            onClick={() => void handleOpenShare()}
            className="h-7 gap-1 px-2 text-[11px]"
          >
            <Share2Icon aria-hidden="true" className="size-3" />
            <span>{thread.sharedMessageId ? "再次分享" : "分享到群"}</span>
          </Button>
          <button
            type="button"
            aria-label="关闭二级会话"
            title="关闭二级会话"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Team Task Board Strip (Captain Overview + Subtask Switcher) */}
      {isTeam && (
        <div className="shrink-0 border-b bg-muted/25 px-3 py-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedView("captain")}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors",
                selectedView === "captain"
                  ? "border-foreground/25 bg-background text-foreground shadow-2xs"
                  : "border-transparent bg-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
              )}
            >
              <CrownIcon aria-hidden="true" className="size-3 text-violet-500" />
              <span>队长总控</span>
              {isCaptainBusy && (
                <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin text-violet-500" />
              )}
            </button>

            {teamTasks.map((task) => {
              const isActive = selectedView === task.id;
              const workerStreaming = Boolean(streamingByTeamTask[task.id]);
              const taskBusy =
                task.status === "running" || task.status === "queued" || workerStreaming;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => setSelectedView(task.id)}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-colors",
                    isActive
                      ? "border-foreground/25 bg-background text-foreground shadow-2xs"
                      : "border-transparent bg-background/40 text-muted-foreground hover:bg-background/80 hover:text-foreground"
                  )}
                >
                  {taskBusy ? (
                    <Loader2Icon
                      aria-hidden="true"
                      className="size-3 shrink-0 animate-spin text-violet-500"
                    />
                  ) : task.status === "completed" ? (
                    <CheckCircle2Icon
                      aria-hidden="true"
                      className="size-3 shrink-0 text-emerald-500"
                    />
                  ) : task.status === "failed" ? (
                    <AlertCircleIcon
                      aria-hidden="true"
                      className="size-3 shrink-0 text-destructive"
                    />
                  ) : (
                    <CircleIcon
                      aria-hidden="true"
                      className="size-3 shrink-0 text-muted-foreground/60"
                    />
                  )}
                  <span className="font-mono text-[10px] opacity-75">T{task.seq}</span>
                  <span className="max-w-[96px] truncate">{task.assigneeName}</span>
                </button>
              );
            })}
          </div>

          {/* Subtask Detail Bar when viewing a specific Worker tab */}
          {selectedTask && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background px-2.5 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[10.5px] font-semibold text-muted-foreground">
                    T{selectedTask.seq}
                  </span>
                  <span className="truncate text-xs font-semibold text-foreground">
                    {selectedTask.title}
                  </span>
                  {getTaskStatusBadge(
                    selectedTask.status,
                    Boolean(streamingByTeamTask[selectedTask.id])
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                  <span>负责人：{selectedTask.assigneeName}</span>
                  {selectedTask.dependsOn.length > 0 && (
                    <>
                      <span>·</span>
                      <span>
                        依赖{" "}
                        {selectedTask.dependsOn
                          .map((depId) => {
                            const dep = teamTasks.find((t) => t.id === depId);
                            return dep ? `T${dep.seq}` : depId;
                          })
                          .join(", ")}
                      </span>
                    </>
                  )}
                  {selectedTask.attempt > 1 && (
                    <>
                      <span>·</span>
                      <span>第 {selectedTask.attempt} 次尝试</span>
                    </>
                  )}
                </div>
                {selectedTask.error && (
                  <p className="mt-1 text-[11px] text-destructive">{selectedTask.error}</p>
                )}
              </div>

              <Badge
                variant="outline"
                size="sm"
                className="h-5 shrink-0 gap-1 px-2 text-[10px] font-normal text-muted-foreground"
              >
                <EyeIcon aria-hidden="true" className="size-2.5" />
                只读 · 队长调度
              </Badge>
            </div>
          )}
        </div>
      )}

      {/* Share-to-Room Summary Preview Drawer */}
      {shareOpen && (
        <div className="shrink-0 space-y-2 border-b bg-muted/35 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
              <span>总结并分享到「{room.name}」</span>
            </span>
            <button
              type="button"
              aria-label="取消分享"
              onClick={() => setShareOpen(false)}
              className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </div>

          {loadingPreview ? (
            <div className="flex h-24 items-center justify-center gap-2 rounded-xl border bg-background/80 text-xs text-muted-foreground">
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              <span>正在提炼会话总结…</span>
            </div>
          ) : (
            <Textarea
              value={shareDraft}
              onChange={(e) => setShareDraft(e.target.value)}
              rows={4}
              placeholder="编辑要分享到群聊的结论摘要…"
              className="bg-background text-xs"
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] text-muted-foreground">
              发送后将自动引用最初的触发消息
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={publishing}
                onClick={() => setShareOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={loadingPreview || publishing || !shareDraft.trim()}
                onClick={() => void handlePublishShare()}
                className="gap-1"
              >
                <SendIcon aria-hidden="true" className="size-3" />
                {publishing ? "发送中..." : "发送到群"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {shareNotice && !shareOpen && (
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 text-xs",
            shareNotice.tone === "ok"
              ? "bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300"
              : "bg-destructive/10 text-destructive"
          )}
        >
          <span className="inline-flex items-center gap-1.5">
            {shareNotice.tone === "ok" ? (
              <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
            ) : (
              <AlertCircleIcon aria-hidden="true" className="size-3.5" />
            )}
            <span>{shareNotice.text}</span>
          </span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setShareNotice(null)}
            className="rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        </div>
      )}

      {/* Conversation Stream */}
      <ChatConversation
        scroll={scroll}
        label={`${thread.title} 二级会话`}
        jumpLabel="跳到最新"
        contentClassName="px-3.5 pb-4"
      >
        <div className="flex flex-col pt-3">
          {selectedTask && visibleMessages.length === 0 && !activeStreaming && (
            <div className="rounded-xl border border-dashed bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              {selectedTask.status === "pending"
                ? "正在等待前置依赖子任务完成后自动启动…"
                : selectedTask.status === "blocked"
                  ? "前置依赖子任务执行失败，请通过队长总控调整方案或重新派发。"
                  : "任务已创建，等待执行输出…"}
            </div>
          )}

          {visibleMessages.map((msg, idx) => {
            const isOutgoing = currentUserId
              ? msg.senderKind === "human" && msg.senderId === currentUserId
              : msg.senderKind === "human";
            const prev = idx > 0 ? visibleMessages[idx - 1] : null;
            const grouped = prev !== null && prev.senderId === msg.senderId;
            const isHandoff = msg.messageKind === "handoff";

            return (
              <div key={msg.id} className={grouped ? "pt-1" : "pt-3"}>
                <ChatMessage
                  side={isOutgoing ? "outgoing" : "incoming"}
                  grouped={grouped}
                  author={
                    !isOutgoing ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span>{msg.senderName}</span>
                        {isHandoff && (
                          <span className="py-0.2 rounded bg-violet-500/12 px-1 text-[9.5px] font-medium text-violet-600 dark:text-violet-300">
                            任务派发
                          </span>
                        )}
                        {msg.modelLabel && (
                          <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                            {msg.modelLabel}
                          </span>
                        )}
                      </span>
                    ) : undefined
                  }
                  avatar={
                    !isOutgoing ? (
                      isHandoff ? (
                        <Avatar aria-hidden="true" className="size-6">
                          <AvatarFallback className="bg-violet-600 text-[9.5px] font-semibold text-white">
                            Kv
                          </AvatarFallback>
                        </Avatar>
                      ) : isRuntimeAgent ? (
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background">
                          <ProductBrandIcon
                            hint={selectedTask ? selectedTask.brandHint : thread.brandHint}
                            className="size-3.5"
                          />
                        </span>
                      ) : (
                        <Avatar aria-hidden="true" className="size-6">
                          <AvatarFallback className="bg-violet-500/15 text-[10px] font-semibold text-violet-700 dark:text-violet-200">
                            {(
                              (selectedTask ? selectedTask.avatarText : thread.avatarText) ||
                              msg.senderName
                            ).slice(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                      )
                    ) : undefined
                  }
                  footer={
                    <span className="text-[10.5px] text-muted-foreground">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  }
                >
                  <div className="space-y-2">
                    {msg.thinking && <ChatThinkingBlock thinking={msg.thinking} />}
                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <ChatToolTraceList toolCalls={msg.toolCalls} />
                    )}
                    {msg.content && <ChatMessageText text={msg.content} />}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <MessageAttachments
                        attachments={msg.attachments}
                        align={isOutgoing ? "end" : "start"}
                      />
                    )}
                  </div>
                </ChatMessage>
              </div>
            );
          })}

          {activeStreaming && (
            <div className="pt-3">
              {activeStreaming.content ||
              activeStreaming.thinking ||
              activeStreaming.toolCalls.length > 0 ? (
                <ChatMessage
                  side="incoming"
                  author={
                    <span className="inline-flex items-center gap-1.5">
                      <span>{activeStreaming.agentName}</span>
                      {activeStreaming.modelLabel && (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                          {activeStreaming.modelLabel}
                        </span>
                      )}
                    </span>
                  }
                  avatar={
                    isRuntimeAgent ? (
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background">
                        <ProductBrandIcon
                          hint={selectedTask ? selectedTask.brandHint : thread.brandHint}
                          className="size-3.5"
                        />
                      </span>
                    ) : (
                      <Avatar aria-hidden="true" className="size-6">
                        <AvatarFallback className="bg-violet-500/15 text-[10px] font-semibold text-violet-700 dark:text-violet-200">
                          {(
                            (selectedTask ? selectedTask.avatarText : thread.avatarText) ||
                            activeStreaming.agentName
                          ).slice(0, 2)}
                        </AvatarFallback>
                      </Avatar>
                    )
                  }
                >
                  <div className="space-y-2">
                    <ChatThinkingBlock
                      thinking={activeStreaming.thinking}
                      isStreaming
                      hasAnswer={Boolean(activeStreaming.content)}
                    />
                    <ChatToolTraceList toolCalls={activeStreaming.toolCalls} />
                    {activeStreaming.content ? (
                      <ChatMessageText text={activeStreaming.content} />
                    ) : activeStreaming.toolCalls.length > 0 ? (
                      <p className="m-0 text-xs text-muted-foreground">正在执行工具并整理回复…</p>
                    ) : null}
                  </div>
                </ChatMessage>
              ) : (
                <ChatTypingIndicator label={`${activeStreaming.agentName} 正在思考…`} visible />
              )}
            </div>
          )}

          {!activeStreaming && !selectedTask && isTeam && anyWorkerRunning && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-violet-500/20 bg-violet-500/[0.04] px-3 py-2 text-xs text-muted-foreground">
              <Loader2Icon
                aria-hidden="true"
                className="size-3.5 shrink-0 animate-spin text-violet-500"
              />
              <span>
                队员正在后台并行执行中（可点击上方 T 编号查看实时日志，完成后 Kova 将自动验收汇总）…
              </span>
            </div>
          )}

          {!activeStreaming && !isTeam && thread.status === "running" && (
            <div className="pt-3">
              <ChatTypingIndicator label={`${thread.agentName} 正在处理中…`} visible />
            </div>
          )}
        </div>
      </ChatConversation>

      {activeErrorBanner && (
        <div className="mx-3.5 mb-2 flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{activeErrorBanner}</span>
        </div>
      )}

      {/* Captain / Thread Composer — Subtask views are strictly read-only */}
      {selectedTask ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/20 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <EyeIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">
              子 Agent 输出仅支持查看，所有调度与补充指令请通过队长完成
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setSelectedView("captain")}
            className="h-7 shrink-0 gap-1 px-2.5 text-[11px]"
          >
            <CrownIcon aria-hidden="true" className="size-3 text-violet-500" />
            <span>返回队长总控</span>
          </Button>
        </div>
      ) : (
        <div className="shrink-0 border-t px-3 py-2.5">
          <AgentPromptBar
            surface="room_thread"
            workspaceId={room.workspaceId}
            uploadContext={{ roomId: room.id }}
            placeholder={
              isTeam
                ? "随时给 Kova 队长发指令、调整分工或追加子任务…"
                : `继续和 ${thread.agentName} 深入交流…`
            }
            draft={draft}
            onDraftChange={onDraftChange}
            onSend={handleSend}
            isBusy={isComposerBusy}
            onAbort={onAbortStreaming}
            providers={providers}
            prefs={prefs}
            enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
            contextUsage={contextUsage}
            localRuntimeLabel={isRuntimeAgent ? thread.agentName : null}
            localRuntimeBrandHint={isRuntimeAgent ? thread.brandHint : null}
            onSelectModelAndThinking={onSelectModelAndThinking}
            onToggleConnector={onToggleConnector}
            onRunPiCommand={onRunPiCommand}
            onOpenSettings={onOpenSettingsTab}
          />
        </div>
      )}
    </div>
  );
}
