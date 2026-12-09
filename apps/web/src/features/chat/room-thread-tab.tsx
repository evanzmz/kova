"use client";

import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleIcon,
  CrownIcon,
  FolderIcon,
  HashIcon,
  Loader2Icon,
  LockIcon,
  Share2Icon,
  SquareIcon,
} from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { PromptStatusBanners } from "@/features/prompt-bar/prompt-status-banners";
import { formatMessageTime } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
} from "@kova/protocol";
import type {
  AgentRuntimeItem,
  ChatMessageItem,
  Room,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  SettingsSection,
} from "@/types/workbench";
import {
  getTaskStatusBadge,
  getTeamPhaseLabel,
  getThreadToneClass,
  RoomThreadLockedView,
  RoomThreadMessagesFeed,
  RoomThreadReadonlyFooter,
  RoomThreadShareSection,
  RoomThreadSubtaskBanner,
  ThreadAvatar,
  ThreadStatusBadge,
  useRoomThreadState,
} from "./room-thread-shared";

interface RoomThreadTabProps {
  room: Room;
  thread: RoomThreadItem;
  localRuntime?: AgentRuntimeItem;
  triggerMessage?: ChatMessageItem;
  contextMessages?: ChatMessageItem[];
  teamTasks: RoomTeamTaskItem[];
  messages: RoomThreadMessageItem[];
  isLoadingMessages?: boolean;
  streaming: StreamingDraftState | null;
  streamingByTeamTask: Record<string, StreamingDraftState>;
  errorBanner: string | null;
  errorByTeamTask: Record<string, string | null>;
  commandNotice: { tone: "info" | "error"; text: string } | null;
  currentUserId?: string;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  draft: ComposerValue;
  onDraftChange: (value: ComposerValue) => void;
  onSelectModelAndThinking: (patch: Partial<SessionExecutionPreferences>) => void;
  onToggleConnector: (connectorId: string, enabled: boolean) => void;
  onRunPiCommand: (
    command: "compact" | "session",
    customInstructions?: string
  ) => void | Promise<void>;
  onDismissNotice: () => void;
  onLoadMessages: () => Promise<void>;
  onSendMessage: (content: string, attachmentFileIds?: string[]) => Promise<void>;
  onAbortStreaming: () => void;
  onPreviewShare: () => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onPublishShare: (content: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab: (section?: SettingsSection) => void;
  onBackToRoom: () => void;
  onJumpToTriggerMessage: (messageId: string) => void;
}

export function RoomThreadTab({
  room,
  thread,
  localRuntime,
  triggerMessage,
  contextMessages,
  teamTasks,
  messages,
  isLoadingMessages = false,
  streaming,
  streamingByTeamTask,
  errorBanner,
  errorByTeamTask,
  commandNotice,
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
  onDismissNotice,
  onLoadMessages,
  onSendMessage,
  onAbortStreaming,
  onPreviewShare,
  onPublishShare,
  onOpenSettingsTab,
  onBackToRoom,
  onJumpToTriggerMessage,
}: RoomThreadTabProps): ReactElement {
  const [contextExpanded, setContextExpanded] = useState(false);

  const state = useRoomThreadState({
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
  });

  useEffect(() => {
    void onLoadMessages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id]);

  const layoutKey = `${thread.id}:${state.selectedView}:${state.visibleMessages.length}:${state.activeStreaming?.content.length ?? 0}:${state.activeStreaming?.thinking?.length ?? 0}:${state.activeStreaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: state.visibleMessages.length + (state.activeStreaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id, state.selectedView]);

  if (!state.isThreadOwner) {
    return (
      <RoomThreadLockedView
        thread={thread}
        actionLabel={`返回 #${room.name}`}
        onAction={onBackToRoom}
      />
    );
  }

  const handleSend = (text: string, _val: ComposerValue, attachments: MessageAttachment[]) => {
    if (state.selectedTask) return;
    scroll.scrollToLatest();
    const fileIds = attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined;
    return onSendMessage(text, fileIds);
  };

  const completedCount = teamTasks.filter((t) => t.status === "completed").length;
  const effectiveTotal = teamTasks.filter((t) => t.status !== "cancelled").length;
  const actorSubtitle = state.isTeam
    ? `Agent Team · ${(thread.teamMembers ?? []).map((m) => m.name).join(" / ") || "Kova"}`
    : thread.agentName;

  return (
    <section
      aria-label={`会话 ${thread.title}`}
      className="flex h-full min-w-0 flex-1 flex-col bg-popover"
    >
      {/* Top Standalone Session Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-background/80 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={onBackToRoom}
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            <span className="max-w-[120px] truncate">#{room.name}</span>
          </Button>

          <span className="h-3.5 w-px shrink-0 bg-border" />

          <ThreadAvatar thread={thread} />

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-foreground">{thread.title}</h1>
              <ThreadStatusBadge
                thread={thread}
                teamTasks={teamTasks}
                isTeamBusy={state.isTeamBusy}
              />
            </div>
            <div className="hidden items-center gap-2 text-[11px] text-muted-foreground sm:flex">
              <span className="truncate">{actorSubtitle}</span>
              {thread.workingDirectory && (
                <span
                  className="inline-flex max-w-[260px] items-center gap-1 rounded bg-muted/65 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  title={`已锁定工作目录：${thread.workingDirectory}`}
                >
                  <LockIcon aria-hidden="true" className="size-2.5 shrink-0" />
                  <FolderIcon aria-hidden="true" className="size-2.5 shrink-0" />
                  <span className="truncate">{thread.workingDirectory}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {state.isTeam && state.isTeamBusy && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onAbortStreaming}
              className="h-7 gap-1 px-2.5 text-xs text-destructive hover:text-destructive"
              title="停止整个 Agent Team 协作"
            >
              <SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
              <span>停止协作</span>
            </Button>
          )}
          <Button
            type="button"
            variant={
              thread.status === "completed" && !thread.sharedMessageId ? "default" : "outline"
            }
            size="xs"
            disabled={state.isTeamBusy || messages.length === 0}
            onClick={() => void state.handleOpenShare()}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <Share2Icon aria-hidden="true" className="size-3.5" />
            <span>{thread.sharedMessageId ? "再次分享结论" : "分享到群"}</span>
          </Button>
        </div>
      </header>

      {/* Main Content Split: Centered Conversation Feed (+ Desktop Team Collaboration Sidebar) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Collapsible Origin Context Strip */}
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
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-violet-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
                    <HashIcon aria-hidden="true" className="size-2.5" />
                    <span>{room.name}</span>
                  </span>
                  <span className="truncate text-muted-foreground">
                    {triggerMessage
                      ? `${triggerMessage.senderName}：${triggerMessage.content || "（附件消息）"}`
                      : `由 #${room.name} 群聊消息转入的独立会话`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onJumpToTriggerMessage(thread.triggerMessageId)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                >
                  <span>定位原消息</span>
                  <ArrowUpRightIcon aria-hidden="true" className="size-3" />
                </button>
              </div>

              {contextExpanded && (
                <div className="mt-2 rounded-xl border bg-background/85 px-3 py-2 text-xs">
                  {contextMessages && contextMessages.length > 0 ? (
                    <div className="space-y-2">
                      {contextMessages.map((ctxMsg) => {
                        const isTrigger = ctxMsg.id === thread.triggerMessageId;
                        return (
                          <div
                            key={ctxMsg.id}
                            className={cn(
                              "rounded-lg px-2 py-1.5",
                              isTrigger
                                ? "border border-violet-500/25 bg-violet-500/[0.06]"
                                : "bg-muted/35"
                            )}
                          >
                            <div className="mb-0.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                <span>{ctxMsg.senderName}</span>
                                {isTrigger && (
                                  <span className="rounded bg-violet-500/15 px-1 py-px text-[9.5px] font-medium text-violet-700 dark:text-violet-300">
                                    触发消息
                                  </span>
                                )}
                              </span>
                              <span>{formatMessageTime(ctxMsg.createdAt)}</span>
                            </div>
                            <p className="line-clamp-4 leading-relaxed whitespace-pre-wrap text-foreground/90">
                              {ctxMsg.content || "（附件消息）"}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  ) : triggerMessage ? (
                    <>
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {triggerMessage.senderName}
                        </span>
                        <span>{formatMessageTime(triggerMessage.createdAt)}</span>
                      </div>
                      <p className="leading-relaxed whitespace-pre-wrap text-foreground/90">
                        {triggerMessage.content || "（附件消息）"}
                      </p>
                    </>
                  ) : (
                    <p className="text-muted-foreground">
                      该会话发起于群聊「{room.name}」，可点击右侧「定位原消息」回到群聊上下文。
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Mobile / Narrow Viewport Team Subtask Switcher */}
          {state.isTeam && (
            <div className="shrink-0 border-b bg-muted/20 px-4 py-2 lg:hidden">
              <div className="mx-auto flex w-full max-w-3xl items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => state.setSelectedView("captain")}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors",
                    state.selectedView === "captain"
                      ? "border-foreground/25 bg-background text-foreground shadow-2xs"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
                  )}
                >
                  <CrownIcon aria-hidden="true" className="size-3 text-violet-500" />
                  <span>队长总控</span>
                  {state.isCaptainBusy && (
                    <Loader2Icon
                      aria-hidden="true"
                      className="size-2.5 animate-spin text-violet-500"
                    />
                  )}
                </button>

                {teamTasks.map((task) => {
                  const isActive = state.selectedView === task.id;
                  const workerStreaming = Boolean(streamingByTeamTask[task.id]);
                  const taskBusy =
                    task.status === "running" || task.status === "queued" || workerStreaming;
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => state.setSelectedView(task.id)}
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
                      <span className="max-w-[110px] truncate">{task.assigneeName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Share-to-Room Inline Editor */}
          <RoomThreadShareSection
            roomName={room.name}
            shareOpen={state.shareOpen}
            loadingPreview={state.loadingPreview}
            shareDraft={state.shareDraft}
            publishing={state.publishing}
            shareNotice={state.shareNotice}
            constrained
            onShareDraftChange={state.setShareDraft}
            onCloseShare={() => state.setShareOpen(false)}
            onPublishShare={() => void state.handlePublishShare()}
            onDismissNotice={() => state.setShareNotice(null)}
          />

          {/* Selected Worker Detail Banner */}
          {state.selectedTask && (
            <div className="shrink-0 px-5 pt-3">
              <div className="mx-auto w-full max-w-3xl">
                <RoomThreadSubtaskBanner
                  task={state.selectedTask}
                  allTasks={teamTasks}
                  isStreaming={Boolean(streamingByTeamTask[state.selectedTask.id])}
                />
              </div>
            </div>
          )}

          {/* Spacious Centered Conversation Feed */}
          <ChatConversation
            scroll={scroll}
            label={`${thread.title} 会话记录`}
            jumpLabel="跳到最新消息"
            contentClassName="px-5 pb-6"
          >
            <RoomThreadMessagesFeed
              thread={thread}
              messages={state.visibleMessages}
              selectedTask={state.selectedTask}
              activeStreaming={state.activeStreaming}
              anyWorkerRunning={state.anyWorkerRunning}
              isRuntimeAgent={state.isRuntimeAgent}
              currentUserId={currentUserId}
              spacious
              isLoadingMessages={isLoadingMessages}
              onRetryLoad={() => void onLoadMessages()}
            />
          </ChatConversation>

          <PromptStatusBanners
            commandNotice={state.selectedTask ? null : commandNotice}
            onDismissNotice={onDismissNotice}
            errorBanner={state.activeErrorBanner}
            errorActionLabel={!state.selectedTask ? "重新加载" : undefined}
            onErrorAction={!state.selectedTask ? () => void onLoadMessages() : undefined}
          />

          {/* Spacious Bottom Unified Composer */}
          {state.selectedTask ? (
            <RoomThreadReadonlyFooter
              constrained
              onBackToCaptain={() => state.setSelectedView("captain")}
            />
          ) : (
            <div className="shrink-0 px-5 pt-1 pb-4">
              <div className="mx-auto w-full max-w-3xl">
                <AgentPromptBar
                  surface="room_thread"
                  workspaceId={room.workspaceId}
                  uploadContext={{ roomId: room.id }}
                  placeholder={
                    state.isTeam
                      ? "随时给 Kova 队长发指令、调整分工或追加子任务…"
                      : `继续和 ${thread.agentName} 深入交流（支持拖拽/粘贴附件或 / 命令）…`
                  }
                  draft={draft}
                  onDraftChange={onDraftChange}
                  onSend={handleSend}
                  isBusy={state.isComposerBusy}
                  onAbort={onAbortStreaming}
                  providers={providers}
                  prefs={prefs}
                  enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
                  contextUsage={contextUsage}
                  localRuntimeLabel={state.isRuntimeAgent ? thread.agentName : null}
                  localRuntimeBrandHint={state.isRuntimeAgent ? thread.brandHint : null}
                  localRuntime={localRuntime}
                  onSelectModelAndThinking={onSelectModelAndThinking}
                  onToggleConnector={onToggleConnector}
                  onRunPiCommand={onRunPiCommand}
                  onOpenSettings={onOpenSettingsTab}
                />
              </div>
            </div>
          )}
        </div>

        {/* Desktop Team Collaboration Outline Sidebar (Team Threads Only) */}
        {state.isTeam && (
          <aside
            aria-label="团队协作分工"
            className="hidden w-[300px] shrink-0 border-l bg-muted/15 lg:flex lg:flex-col xl:w-[332px]"
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b px-3.5">
              <span className="text-xs font-semibold text-foreground">团队协作分工</span>
              {effectiveTotal > 0 && (
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {completedCount}/{effectiveTotal} 完成
                </span>
              )}
            </div>

            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-2 p-3">
                {/* Captain Overview Card */}
                <button
                  type="button"
                  onClick={() => state.setSelectedView("captain")}
                  className={cn(
                    "w-full rounded-xl border p-3 text-left transition-all",
                    state.selectedView === "captain"
                      ? "border-foreground/30 bg-background shadow-2xs ring-1 ring-foreground/10"
                      : "border-border/80 bg-background/60 hover:border-foreground/20 hover:bg-background"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white">
                        <CrownIcon aria-hidden="true" className="size-3.5" />
                      </span>
                      <span className="text-xs font-semibold text-foreground">队长总控 · Kova</span>
                    </div>
                    {state.isCaptainBusy && (
                      <Loader2Icon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 animate-spin text-violet-500"
                      />
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {getTeamPhaseLabel(thread, teamTasks)} · 负责分工拆解、并行调度与结论汇总
                  </p>
                </button>

                {/* Worker Subtasks */}
                {teamTasks.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="px-1 text-[10.5px] font-medium text-muted-foreground">
                      执行子任务 ({teamTasks.length})
                    </div>
                    {teamTasks.map((task) => {
                      const isActive = state.selectedView === task.id;
                      const workerStreaming = Boolean(streamingByTeamTask[task.id]);
                      const isBusy =
                        task.status === "running" || task.status === "queued" || workerStreaming;
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => state.setSelectedView(task.id)}
                          className={cn(
                            "w-full rounded-xl border p-2.5 text-left transition-all",
                            isActive
                              ? "border-foreground/30 bg-background shadow-2xs ring-1 ring-foreground/10"
                              : "border-border/75 bg-background/60 hover:border-foreground/20 hover:bg-background"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {task.assigneeSource === "runtime" ? (
                                <span className="flex size-5 shrink-0 items-center justify-center rounded-md border bg-background">
                                  <ProductBrandIcon hint={task.brandHint} className="size-3" />
                                </span>
                              ) : (
                                <Avatar aria-hidden="true" className="size-5 shrink-0">
                                  <AvatarFallback
                                    className={cn(
                                      "text-[9.5px] font-semibold",
                                      getThreadToneClass(task.avatarTone)
                                    )}
                                  >
                                    {(task.avatarText || task.assigneeName).slice(0, 2)}
                                  </AvatarFallback>
                                </Avatar>
                              )}
                              <span className="font-mono text-[10.5px] font-semibold text-muted-foreground">
                                T{task.seq}
                              </span>
                              <span className="truncate text-xs font-medium text-foreground">
                                {task.assigneeName}
                              </span>
                            </div>
                            {getTaskStatusBadge(task.status, isBusy)}
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-snug text-foreground/90">
                            {task.title}
                          </p>

                          {(task.resultSummary || task.statusSummary || task.error) && (
                            <p
                              className={cn(
                                "mt-1 line-clamp-2 text-[10.5px]",
                                task.error ? "text-destructive" : "text-muted-foreground"
                              )}
                            >
                              {task.error || task.resultSummary || task.statusSummary}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </ScrollArea>
          </aside>
        )}
      </div>
    </section>
  );
}
