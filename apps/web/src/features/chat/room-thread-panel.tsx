"use client";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CircleIcon,
  CrownIcon,
  FolderIcon,
  Loader2Icon,
  LockIcon,
  Maximize2Icon,
  Share2Icon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { type ReactElement, useEffect } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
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
  Room,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  SettingsSection,
} from "@/types/workbench";
import {
  RoomThreadLockedView,
  RoomThreadMessagesFeed,
  RoomThreadReadonlyFooter,
  RoomThreadShareSection,
  RoomThreadSubtaskBanner,
  ThreadAvatar,
  ThreadStatusBadge,
  useRoomThreadState,
} from "./room-thread-shared";

interface RoomThreadPanelProps {
  room: Room;
  thread: RoomThreadItem;
  localRuntime?: AgentRuntimeItem;
  teamTasks: RoomTeamTaskItem[];
  messages: RoomThreadMessageItem[];
  isLoadingMessages?: boolean;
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
  onSelectModelAndThinking: (patch: Partial<SessionExecutionPreferences>) => void;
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
  onOpenInTab?: () => void;
  onRetryLoad?: () => void;
  onClose: () => void;
}

export function RoomThreadPanel({
  room,
  thread,
  localRuntime,
  teamTasks,
  messages,
  isLoadingMessages = false,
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
  onOpenInTab,
  onRetryLoad,
  onClose,
}: RoomThreadPanelProps): ReactElement {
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

  const layoutKey = `${thread.id}:${state.selectedView}:${state.visibleMessages.length}:${state.activeStreaming?.content.length ?? 0}:${state.activeStreaming?.thinking?.length ?? 0}:${state.activeStreaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: state.visibleMessages.length + (state.activeStreaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id, state.selectedView]);

  const handleSend = (text: string, _val: ComposerValue, attachments: MessageAttachment[]) => {
    if (state.selectedTask) return;
    scroll.scrollToLatest();
    const fileIds = attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined;
    return onSendMessage(text, fileIds);
  };

  if (!state.isThreadOwner) {
    return <RoomThreadLockedView thread={thread} actionLabel="关闭二级会话" onAction={onClose} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <ThreadAvatar thread={thread} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-xs font-semibold text-foreground">{thread.title}</h2>
              <ThreadStatusBadge
                thread={thread}
                teamTasks={teamTasks}
                isTeamBusy={state.isTeamBusy}
              />
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span className="truncate">
                {state.isTeam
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
            {thread.workingDirectory && (
              <div
                className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                title={`已锁定工作目录：${thread.workingDirectory}`}
              >
                <LockIcon aria-hidden="true" className="size-2.5 shrink-0" />
                <FolderIcon aria-hidden="true" className="size-2.5 shrink-0" />
                <span className="truncate">{thread.workingDirectory}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {state.isTeam && state.isTeamBusy && (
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
            disabled={state.isTeamBusy || messages.length === 0}
            onClick={() => void state.handleOpenShare()}
            className="h-7 gap-1 px-2 text-[11px]"
          >
            <Share2Icon aria-hidden="true" className="size-3" />
            <span>{thread.sharedMessageId ? "再次分享" : "分享到群"}</span>
          </Button>
          {onOpenInTab && (
            <button
              type="button"
              aria-label="在独立标签页中打开"
              title="在独立标签页中打开"
              onClick={onOpenInTab}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Maximize2Icon aria-hidden="true" className="size-3.5" />
            </button>
          )}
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
      {state.isTeam && (
        <div className="shrink-0 border-b bg-muted/25 px-3 py-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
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
                <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin text-violet-500" />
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
                  <span className="max-w-[96px] truncate">{task.assigneeName}</span>
                </button>
              );
            })}
          </div>

          {state.selectedTask && (
            <div className="mt-2">
              <RoomThreadSubtaskBanner
                task={state.selectedTask}
                allTasks={teamTasks}
                isStreaming={Boolean(streamingByTeamTask[state.selectedTask.id])}
              />
            </div>
          )}
        </div>
      )}

      {/* Share-to-Room Summary Preview Drawer */}
      <RoomThreadShareSection
        roomName={room.name}
        shareOpen={state.shareOpen}
        loadingPreview={state.loadingPreview}
        shareDraft={state.shareDraft}
        publishing={state.publishing}
        shareNotice={state.shareNotice}
        onShareDraftChange={state.setShareDraft}
        onCloseShare={() => state.setShareOpen(false)}
        onPublishShare={() => void state.handlePublishShare()}
        onDismissNotice={() => state.setShareNotice(null)}
      />

      {/* Conversation Stream */}
      <ChatConversation
        scroll={scroll}
        label={`${thread.title} 二级会话`}
        jumpLabel="跳到最新"
        contentClassName="px-3.5 pb-4"
      >
        <RoomThreadMessagesFeed
          thread={thread}
          messages={state.visibleMessages}
          selectedTask={state.selectedTask}
          activeStreaming={state.activeStreaming}
          anyWorkerRunning={state.anyWorkerRunning}
          isRuntimeAgent={state.isRuntimeAgent}
          currentUserId={currentUserId}
          isLoadingMessages={isLoadingMessages}
          onRetryLoad={onRetryLoad}
        />
      </ChatConversation>

      {state.activeErrorBanner && (
        <div className="mx-3.5 mb-2 flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{state.activeErrorBanner}</span>
        </div>
      )}

      {/* Captain / Thread Composer — Subtask views are strictly read-only */}
      {state.selectedTask ? (
        <RoomThreadReadonlyFooter onBackToCaptain={() => state.setSelectedView("captain")} />
      ) : (
        <div className="shrink-0 border-t px-3 py-2.5">
          <AgentPromptBar
            surface="room_thread"
            workspaceId={room.workspaceId}
            uploadContext={{ roomId: room.id }}
            placeholder={
              state.isTeam
                ? "随时给 Kova 队长发指令、调整分工或追加子任务…"
                : `继续和 ${thread.agentName} 深入交流…`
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
      )}
    </div>
  );
}
