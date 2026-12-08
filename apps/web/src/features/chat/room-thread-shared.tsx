"use client";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CrownIcon,
  EyeIcon,
  Loader2Icon,
  LockIcon,
  SendIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { Fragment, type ReactElement, useMemo, useState } from "react";
import { ChatDatePill } from "@/components/chat/chat-date-pill";
import { ChatExecutionTrace } from "@/components/chat/chat-execution-trace";
import { ChatResponseActions } from "@/components/chat/chat-response-actions";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { MarkdownContent } from "@/components/shared/markdown-content";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MessageAttachments } from "@/features/files/message-attachments";
import { formatDatePillLabel, formatMessageTime, getDayKey } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type { RoomTeamTaskItem, RoomThreadItem, RoomThreadMessageItem } from "@/types/workbench";

export function getThreadToneClass(tone?: string): string {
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

export function getTeamPhaseLabel(thread: RoomThreadItem, tasks: RoomTeamTaskItem[]): string {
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

export function getTaskStatusBadge(status: RoomTeamTaskItem["status"], isStreaming: boolean) {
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

export function ThreadAvatar({
  thread,
  className,
}: {
  thread: RoomThreadItem;
  className?: string;
}): ReactElement {
  if (thread.kind === "team") {
    return (
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white",
          className
        )}
      >
        <UsersIcon aria-hidden="true" className="size-3.5" />
      </span>
    );
  }
  if (thread.agentSource === "runtime") {
    return (
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background",
          className
        )}
      >
        <ProductBrandIcon hint={thread.brandHint} className="size-4" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg text-[10.5px] font-semibold",
        getThreadToneClass(thread.avatarTone),
        className
      )}
    >
      {(thread.avatarText || thread.agentName).slice(0, 2)}
    </span>
  );
}

export function ThreadStatusBadge({
  thread,
  teamTasks,
  isTeamBusy,
}: {
  thread: RoomThreadItem;
  teamTasks: RoomTeamTaskItem[];
  isTeamBusy: boolean;
}): ReactElement {
  const isTeam = thread.kind === "team";
  if (isTeamBusy) {
    return (
      <Badge variant="info" size="sm" className="h-4 shrink-0 gap-1 px-1.5 text-[9.5px]">
        <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
        {isTeam ? getTeamPhaseLabel(thread, teamTasks) : "执行中"}
      </Badge>
    );
  }
  if (thread.status === "failed" || thread.teamPhase === "waiting_human") {
    return (
      <Badge variant="error" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        {thread.teamPhase === "waiting_human" ? "需人工处理" : "失败"}
      </Badge>
    );
  }
  if (thread.sharedMessageId) {
    return (
      <Badge variant="secondary" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
        已分享
      </Badge>
    );
  }
  return (
    <Badge variant="success" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
      已完成
    </Badge>
  );
}

interface UseRoomThreadStateParams {
  thread: RoomThreadItem;
  teamTasks: RoomTeamTaskItem[];
  messages: RoomThreadMessageItem[];
  streaming: StreamingDraftState | null;
  streamingByTeamTask: Record<string, StreamingDraftState>;
  errorBanner: string | null;
  errorByTeamTask: Record<string, string | null>;
  currentUserId?: string;
  onPreviewShare: () => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onPublishShare: (content: string) => Promise<{ ok: boolean; error?: string }>;
}

export function useRoomThreadState({
  thread,
  teamTasks,
  messages,
  streaming,
  streamingByTeamTask,
  errorBanner,
  errorByTeamTask,
  currentUserId,
  onPreviewShare,
  onPublishShare,
}: UseRoomThreadStateParams) {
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

  const isThreadOwner = !currentUserId || thread.createdByUserId === currentUserId;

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

  return {
    isTeam,
    selectedView,
    setSelectedView,
    selectedTask,
    visibleMessages,
    activeStreaming,
    activeErrorBanner,
    anyWorkerRunning,
    isTeamBusy,
    isCaptainBusy,
    isComposerBusy,
    isRuntimeAgent,
    isThreadOwner,
    shareOpen,
    setShareOpen,
    loadingPreview,
    shareDraft,
    setShareDraft,
    publishing,
    shareNotice,
    setShareNotice,
    handleOpenShare,
    handlePublishShare,
  };
}

export function RoomThreadLockedView({
  thread,
  actionLabel = "关闭二级会话",
  onAction,
}: {
  thread: RoomThreadItem;
  actionLabel?: string;
  onAction: () => void;
}): ReactElement {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <LockIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="truncate text-xs font-semibold text-foreground">{thread.title}</h2>
        </div>
        <button
          type="button"
          aria-label={actionLabel}
          title={actionLabel}
          onClick={onAction}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <LockIcon aria-hidden="true" className="size-4" />
        </div>
        <p className="text-sm font-medium text-foreground">仅发起人可查看此会话</p>
        <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
          该会话由 {thread.createdByName}{" "}
          发起，执行过程与对话记录仅发起人可见。待其分享总结后可在主群查看结论。
        </p>
      </div>
    </div>
  );
}

export function RoomThreadShareSection({
  roomName,
  shareOpen,
  loadingPreview,
  shareDraft,
  publishing,
  shareNotice,
  constrained = false,
  onShareDraftChange,
  onCloseShare,
  onPublishShare,
  onDismissNotice,
}: {
  roomName: string;
  shareOpen: boolean;
  loadingPreview: boolean;
  shareDraft: string;
  publishing: boolean;
  shareNotice: { tone: "ok" | "error"; text: string } | null;
  constrained?: boolean;
  onShareDraftChange: (value: string) => void;
  onCloseShare: () => void;
  onPublishShare: () => void;
  onDismissNotice: () => void;
}): ReactElement | null {
  if (!shareOpen && !shareNotice) return null;

  return (
    <>
      {shareOpen && (
        <div className="shrink-0 border-b bg-muted/35 px-4 py-3">
          <div className={cn("space-y-2", constrained && "mx-auto w-full max-w-3xl")}>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
                <span>总结并分享到「{roomName}」</span>
              </span>
              <button
                type="button"
                aria-label="取消分享"
                onClick={onCloseShare}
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
                onChange={(e) => onShareDraftChange(e.target.value)}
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
                  onClick={onCloseShare}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={loadingPreview || publishing || !shareDraft.trim()}
                  onClick={onPublishShare}
                  className="gap-1"
                >
                  <SendIcon aria-hidden="true" className="size-3" />
                  {publishing ? "发送中..." : "发送到群"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {shareNotice && !shareOpen && (
        <div
          className={cn(
            "shrink-0 border-b px-4 py-2 text-xs",
            shareNotice.tone === "ok"
              ? "bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300"
              : "bg-destructive/10 text-destructive"
          )}
        >
          <div
            className={cn(
              "flex items-center justify-between gap-2",
              constrained && "mx-auto w-full max-w-3xl"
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
              onClick={onDismissNotice}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function RoomThreadSubtaskBanner({
  task,
  allTasks,
  isStreaming,
}: {
  task: RoomTeamTaskItem;
  allTasks: RoomTeamTaskItem[];
  isStreaming: boolean;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10.5px] font-semibold text-muted-foreground">
            T{task.seq}
          </span>
          <span className="truncate text-xs font-semibold text-foreground">{task.title}</span>
          {getTaskStatusBadge(task.status, isStreaming)}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
          <span>负责人：{task.assigneeName}</span>
          {task.dependsOn.length > 0 && (
            <>
              <span>·</span>
              <span>
                依赖{" "}
                {task.dependsOn
                  .map((depId) => {
                    const dep = allTasks.find((t) => t.id === depId);
                    return dep ? `T${dep.seq}` : depId;
                  })
                  .join(", ")}
              </span>
            </>
          )}
          {task.attempt > 1 && (
            <>
              <span>·</span>
              <span>第 {task.attempt} 次尝试</span>
            </>
          )}
        </div>
        {task.error && <p className="mt-1 text-[11px] text-destructive">{task.error}</p>}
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
  );
}

export function RoomThreadMessagesFeed({
  thread,
  messages,
  selectedTask,
  activeStreaming,
  anyWorkerRunning,
  isRuntimeAgent,
  currentUserId,
  spacious = false,
  isLoadingMessages = false,
  onRetryLoad,
}: {
  thread: RoomThreadItem;
  messages: RoomThreadMessageItem[];
  selectedTask: RoomTeamTaskItem | null;
  activeStreaming: StreamingDraftState | null;
  anyWorkerRunning: boolean;
  isRuntimeAgent: boolean;
  currentUserId?: string;
  spacious?: boolean;
  isLoadingMessages?: boolean;
  onRetryLoad?: () => void;
}): ReactElement {
  const isTeam = thread.kind === "team";
  const avatarSizeClass = spacious ? "size-7" : "size-6";

  return (
    <div className={cn("flex flex-col", spacious ? "mx-auto w-full max-w-3xl pt-4" : "pt-3")}>
      {messages.length === 0 && !activeStreaming && !selectedTask && (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
          {isLoadingMessages ? (
            <>
              <Loader2Icon
                aria-hidden="true"
                className="size-4 animate-spin text-muted-foreground"
              />
              <span>正在加载会话对话历史…</span>
            </>
          ) : thread.status !== "running" ? (
            <>
              <span>暂无会话历史消息</span>
              {onRetryLoad && (
                <Button type="button" variant="outline" size="xs" onClick={onRetryLoad}>
                  重新加载
                </Button>
              )}
            </>
          ) : null}
        </div>
      )}

      {selectedTask && messages.length === 0 && !activeStreaming && (
        <div className="rounded-xl border border-dashed bg-muted/20 p-4 text-center text-xs text-muted-foreground">
          {selectedTask.status === "pending"
            ? "正在等待前置依赖子任务完成后自动启动…"
            : selectedTask.status === "blocked"
              ? "前置依赖子任务执行失败，请通过队长总控调整方案或重新派发。"
              : "任务已创建，等待执行输出…"}
        </div>
      )}

      {messages.map((msg, idx) => {
        const isOutgoing = currentUserId
          ? msg.senderKind === "human" && msg.senderId === currentUserId
          : msg.senderKind === "human";
        const prev = idx > 0 ? messages[idx - 1] : null;
        const currentDay = getDayKey(msg.createdAt);
        const prevDay = prev ? getDayKey(prev.createdAt) : null;
        const showDatePill = spacious && currentDay !== prevDay;
        const grouped = !showDatePill && prev !== null && prev.senderId === msg.senderId;
        const isHandoff = msg.messageKind === "handoff";

        return (
          <Fragment key={msg.id}>
            {showDatePill && (
              <div className={cn("mb-4", idx > 0 && "mt-5")}>
                <ChatDatePill>{formatDatePillLabel(msg.createdAt)}</ChatDatePill>
              </div>
            )}

            <div className={showDatePill ? "" : grouped ? "pt-1" : spacious ? "pt-3.5" : "pt-3"}>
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
                      <Avatar aria-hidden="true" className={avatarSizeClass}>
                        <AvatarFallback className="bg-violet-600 text-[9.5px] font-semibold text-white">
                          Kv
                        </AvatarFallback>
                      </Avatar>
                    ) : isRuntimeAgent ? (
                      <span
                        className={cn(
                          "flex shrink-0 items-center justify-center rounded-full border bg-background",
                          avatarSizeClass
                        )}
                      >
                        <ProductBrandIcon
                          hint={selectedTask ? selectedTask.brandHint : thread.brandHint}
                          className={spacious ? "size-4" : "size-3.5"}
                        />
                      </span>
                    ) : (
                      <Avatar aria-hidden="true" className={avatarSizeClass}>
                        <AvatarFallback
                          className={cn(
                            "bg-violet-500/15 font-semibold text-violet-700 dark:text-violet-200",
                            spacious ? "text-[11px]" : "text-[10px]"
                          )}
                        >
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
                  <span
                    className={cn(
                      "text-muted-foreground",
                      spacious ? "text-[11px]" : "text-[10.5px]"
                    )}
                  >
                    {formatMessageTime(msg.createdAt)}
                  </span>
                }
              >
                <div className="min-w-0 space-y-2">
                  {(msg.thinking || (msg.toolCalls && msg.toolCalls.length > 0)) && (
                    <ChatExecutionTrace
                      thinking={msg.thinking}
                      toolCalls={msg.toolCalls}
                      hasAnswer={Boolean(msg.content)}
                    />
                  )}
                  {msg.content &&
                    (msg.senderKind === "agent" ? (
                      <>
                        <MarkdownContent content={msg.content} />
                        <ChatResponseActions content={msg.content} />
                      </>
                    ) : (
                      <ChatMessageText text={msg.content} />
                    ))}
                  {msg.attachments && msg.attachments.length > 0 && (
                    <MessageAttachments
                      attachments={msg.attachments}
                      align={isOutgoing ? "end" : "start"}
                    />
                  )}
                </div>
              </ChatMessage>
            </div>
          </Fragment>
        );
      })}

      {activeStreaming && (
        <div className={spacious ? "pt-3.5" : "pt-3"}>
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
                  <span
                    className={cn(
                      "flex shrink-0 items-center justify-center rounded-full border bg-background",
                      avatarSizeClass
                    )}
                  >
                    <ProductBrandIcon
                      hint={selectedTask ? selectedTask.brandHint : thread.brandHint}
                      className={spacious ? "size-4" : "size-3.5"}
                    />
                  </span>
                ) : (
                  <Avatar aria-hidden="true" className={avatarSizeClass}>
                    <AvatarFallback
                      className={cn(
                        "bg-violet-500/15 font-semibold text-violet-700 dark:text-violet-200",
                        spacious ? "text-[11px]" : "text-[10px]"
                      )}
                    >
                      {(
                        (selectedTask ? selectedTask.avatarText : thread.avatarText) ||
                        activeStreaming.agentName
                      ).slice(0, 2)}
                    </AvatarFallback>
                  </Avatar>
                )
              }
            >
              <div className="min-w-0 space-y-2">
                <ChatExecutionTrace
                  thinking={activeStreaming.thinking}
                  toolCalls={activeStreaming.toolCalls}
                  isStreaming
                  hasAnswer={Boolean(activeStreaming.content)}
                />
                {activeStreaming.content ? (
                  <MarkdownContent content={activeStreaming.content} isStreaming />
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
            队员正在后台并行执行中（可点击子任务查看实时日志，完成后 Kova 将自动验收汇总）…
          </span>
        </div>
      )}

      {!activeStreaming && !isTeam && thread.status === "running" && (
        <div className={spacious ? "pt-3.5" : "pt-3"}>
          <ChatTypingIndicator label={`${thread.agentName} 正在处理中…`} visible />
        </div>
      )}
    </div>
  );
}

export function RoomThreadReadonlyFooter({
  onBackToCaptain,
  constrained = false,
}: {
  onBackToCaptain: () => void;
  constrained?: boolean;
}): ReactElement {
  return (
    <div className="shrink-0 border-t bg-muted/20 px-4 py-2.5">
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          constrained && "mx-auto w-full max-w-3xl"
        )}
      >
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
          onClick={onBackToCaptain}
          className="h-7 shrink-0 gap-1 px-2.5 text-[11px]"
        >
          <CrownIcon aria-hidden="true" className="size-3 text-violet-500" />
          <span>返回队长总控</span>
        </Button>
      </div>
    </div>
  );
}
