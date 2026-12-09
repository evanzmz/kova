"use client";

import {
  AlertCircleIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BellRingIcon,
  BotIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleIcon,
  ClipboardCheckIcon,
  ClipboardPlusIcon,
  CopyIcon,
  HashIcon,
  HistoryIcon,
  Loader2Icon,
  LockIcon,
  MegaphoneIcon,
  ReplyIcon,
  Settings2Icon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { Fragment, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatDatePill } from "@/components/chat/chat-date-pill";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatExecutionTrace } from "@/components/chat/chat-execution-trace";
import { ChatResponseActions } from "@/components/chat/chat-response-actions";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { ChatUnreadDivider } from "@/components/chat/chat-unread-divider";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { isKovaAgentIdentity, KovaAvatar } from "@/components/shared/kova-mascot";
import { MarkdownContent } from "@/components/shared/markdown-content";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { ComposerItemValue, ComposerTrigger, ComposerValue } from "@/components/ui/composer";
import { Drawer, DrawerPopup } from "@/components/ui/drawer";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { PromptStatusBanners } from "@/features/prompt-bar/prompt-status-banners";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  playNotificationChime,
  requestBrowserNotificationPermission,
  showBrowserRoomNotification,
  updateNotificationPreferences,
  useBrowserNotificationStatus,
  useNotificationPreferences,
} from "@/lib/browser-notifications";
import { doesMessageMentionUser } from "@/lib/room-mentions";
import { cn } from "@/lib/utils";
import {
  hasWorkspacePermission,
  type ContextUsageSnapshot,
  type MessageAttachment,
  type ModelProviderItem,
  type SessionExecutionPreferences,
  type ThinkingLevel,
  type WorkspaceMemberItem,
  type WorkspaceRole,
} from "@kova/protocol";
import type {
  CreateTaskInput,
  RoomRightPanelMode,
  StreamingDraftState,
  UpdateTaskPatch,
} from "@/stores/workbench/types";
import type {
  ChatMessageItem,
  CustomAgentItem,
  Room,
  RoomAiReplyMode,
  RoomMember,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  RuntimeMachineItem,
  SettingsSection,
  TaskItem,
  TaskSession,
} from "@/types/workbench";
import { formatDatePillLabel, formatMessageTime, getDayKey } from "@/lib/time-utils";
import { RoomSidePanel, type RoomSidePanelTab } from "./room-side-panel";
import { RoomThreadPanel } from "./room-thread-panel";
import { RoomThreadRail } from "./room-thread-rail";
import { type RoomSidePanelBucket, useRoomSidePanelResize } from "./use-room-side-panel-resize";

interface GroupChatPanelProps {
  room: Room;
  currentUserId?: string;
  currentUserHandle?: string;
  currentUserName?: string;
  unreadDivider?: { firstMessageId: string; count: number };
  currentRole?: WorkspaceRole;
  canDeleteRoom: boolean;
  rightPanelMode?: RoomRightPanelMode;
  onRightPanelModeChange?: (mode: RoomRightPanelMode) => void;
  highlightedExternalMessageId?: string;
  onOpenThreadInTab?: (threadId: string) => void;
  workspaceAgents: CustomAgentItem[];
  workspaceMachines: RuntimeMachineItem[];
  workspaceMembers: WorkspaceMemberItem[];
  tasks: TaskItem[];
  taskSessions: TaskSession[];
  defaultAssigneeName: string;
  messages: ChatMessageItem[];
  threads: RoomThreadItem[];
  teamTasksByThread: Record<string, RoomTeamTaskItem[]>;
  threadMessagesByThread: Record<string, RoomThreadMessageItem[]>;
  loadingByThread?: Record<string, boolean>;
  streaming: StreamingDraftState | null;
  streamingByThread: Record<string, StreamingDraftState>;
  streamingByTeamTask: Record<string, StreamingDraftState>;
  errorBanner: string | null;
  errorByThread: Record<string, string | null>;
  errorByTeamTask: Record<string, string | null>;
  commandNotice: { tone: "info" | "error"; text: string } | null;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  draft: ComposerValue;
  draftsByThread: Record<string, ComposerValue>;
  onDraftChange: (value: ComposerValue) => void;
  onThreadDraftChange: (threadId: string, value: ComposerValue) => void;
  getThreadExecutionProps: (threadId: string) => {
    providers: ModelProviderItem[];
    prefs?: SessionExecutionPreferences;
    enabledWorkspaceConnectorIds?: string[];
    contextUsage?: ContextUsageSnapshot | null;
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
    onOpenSettingsTab: (section?: SettingsSection) => void;
  };
  onLoadThreadMessages: (threadId: string) => Promise<void>;
  onSendThreadMessage: (
    threadId: string,
    content: string,
    attachmentFileIds?: string[]
  ) => Promise<void>;
  onAbortThreadStreaming: (threadId: string) => void;
  onPromoteMessageToThread: (
    messageId: string
  ) => Promise<{ ok: boolean; thread?: RoomThreadItem; error?: string }>;
  onPreviewThreadShare: (
    threadId: string
  ) => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onPublishThreadShare: (
    threadId: string,
    content: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRoom: (patch: {
    name?: string;
    description?: string | null;
    announcement?: string | null;
    aiReplyMode?: RoomAiReplyMode;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateMyRoomPreferences: (patch: {
    localWorkingDirectory: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteRoom: () => Promise<{ ok: boolean; error?: string }>;
  onAddRoomMember: (
    input:
      | { kind: "custom_agent"; agentId: string }
      | { kind: "local_runtime"; runtimeId: string }
      | { kind: "human"; userId: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRemoveRoomMember: (memberId: string) => Promise<{ ok: boolean; error?: string }>;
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
  onSendMessage: (payload: {
    content: string;
    mentions: string[];
    attachmentFileIds?: string[];
    replyToMessageId?: string;
  }) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onConvertMessageToTask: (message: ChatMessageItem) => Promise<void>;
  onOpenTask: (task: TaskItem) => void;
  onCreateTask: (input: CreateTaskInput) => Promise<unknown>;
  onUpdateTask: (taskId: string, patch: UpdateTaskPatch) => Promise<void>;
  onAbortStreaming: () => void;
  onResetRoom: () => Promise<void>;
}

function getAvatarToneClass(kind: "human" | "agent"): string {
  return kind === "agent"
    ? "bg-violet-500/15 text-violet-700 dark:bg-violet-400/20 dark:text-violet-200"
    : "bg-muted text-foreground";
}

export function GroupChatPanel({
  room,
  currentUserId,
  currentUserHandle,
  currentUserName,
  unreadDivider,
  currentRole = "owner",
  canDeleteRoom,
  rightPanelMode,
  onRightPanelModeChange,
  highlightedExternalMessageId,
  onOpenThreadInTab,
  workspaceAgents,
  workspaceMachines,
  workspaceMembers,
  tasks,
  taskSessions,
  defaultAssigneeName,
  messages,
  threads,
  teamTasksByThread,
  threadMessagesByThread,
  loadingByThread,
  streaming,
  streamingByThread,
  streamingByTeamTask,
  errorBanner,
  errorByThread,
  errorByTeamTask,
  commandNotice,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  draft,
  draftsByThread,
  onDraftChange,
  onThreadDraftChange,
  getThreadExecutionProps,
  onLoadThreadMessages,
  onSendThreadMessage,
  onAbortThreadStreaming,
  onPromoteMessageToThread,
  onPreviewThreadShare,
  onPublishThreadShare,
  onUpdateRoom,
  onUpdateMyRoomPreferences,
  onDeleteRoom,
  onAddRoomMember,
  onRemoveRoomMember,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onDismissNotice,
  onOpenSettingsTab,
  onSendMessage,
  onDeleteMessage,
  onConvertMessageToTask,
  onOpenTask,
  onCreateTask,
  onUpdateTask,
  onAbortStreaming,
  onResetRoom,
}: GroupChatPanelProps): ReactElement {
  const isDesktop = useMediaQuery("lg");
  const [localPanelMode, setLocalPanelMode] = useState<RoomRightPanelMode | undefined>(undefined);
  const effectiveOverride = onRightPanelModeChange !== undefined ? rightPanelMode : localPanelMode;
  const activePanelMode: RoomRightPanelMode =
    effectiveOverride !== undefined
      ? effectiveOverride
      : isDesktop
        ? { kind: "tab", tab: "tasks" }
        : null;

  const setPanelMode = (
    next: RoomRightPanelMode | ((prev: RoomRightPanelMode) => RoomRightPanelMode)
  ): void => {
    const resolved = typeof next === "function" ? next(activePanelMode) : next;
    if (onRightPanelModeChange) {
      onRightPanelModeChange(resolved);
    } else {
      setLocalPanelMode(resolved);
    }
  };

  const activePanelTab: RoomSidePanelTab | null =
    activePanelMode?.kind === "tab" ? activePanelMode.tab : null;
  const activeThreadId: string | null =
    activePanelMode?.kind === "thread" ? activePanelMode.threadId : null;

  const threadsById = useMemo(() => {
    const map: Record<string, RoomThreadItem> = {};
    for (const thread of threads) {
      map[thread.id] = thread;
    }
    return map;
  }, [threads]);

  const isOwnThread = (thread?: RoomThreadItem | null): boolean =>
    Boolean(thread && (!currentUserId || thread.createdByUserId === currentUserId));

  const candidateThread = activeThreadId ? (threadsById[activeThreadId] ?? null) : null;
  const activeThread = isOwnThread(candidateThread) ? candidateThread : null;

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const sidePanelRef = useRef<HTMLElement>(null);
  const sidePanelBucket: RoomSidePanelBucket =
    activeThread?.kind === "team" ? "team" : activeThread ? "thread" : "tab";
  const sidePanelResize = useRoomSidePanelResize({
    bucket: sidePanelBucket,
    splitContainerRef,
    sidePanelRef,
    enabled: isDesktop,
  });

  useEffect(() => {
    if (!activeThread) return;
    void onLoadThreadMessages(activeThread.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThread?.id]);

  const roomTasks = useMemo(
    () => tasks.filter((task) => task.roomId === room.id),
    [tasks, room.id]
  );

  const sessionCountByTaskId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const session of taskSessions) {
      counts[session.taskId] = (counts[session.taskId] ?? 0) + 1;
    }
    return counts;
  }, [taskSessions]);

  const [replyTarget, setReplyTarget] = useState<ChatMessageItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const messageNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const effectiveHighlightedMsgId = highlightedMsgId ?? highlightedExternalMessageId ?? null;

  useEffect(() => {
    if (!highlightedExternalMessageId) return;
    const timer = requestAnimationFrame(() => {
      const node = messageNodeMapRef.current.get(highlightedExternalMessageId);
      node?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(timer);
  }, [highlightedExternalMessageId]);

  const scrollToMessage = (messageId: string): void => {
    const node = messageNodeMapRef.current.get(messageId);
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(messageId);
    setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === messageId ? null : prev));
    }, 1800);
  };

  const handleCopyMessage = async (message: ChatMessageItem): Promise<void> => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === message.id ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const aiReplyMode: RoomAiReplyMode = room.aiReplyMode ?? "mention";
  const autoReplyAi = aiReplyMode === "auto";
  const isBusy = Boolean(streaming);
  const memberHandles = useMemo(() => room.members.map((m) => m.handle), [room.members]);
  const selfHighlightHandles = useMemo(() => {
    const list = ["all", "everyone", "所有人", "全体成员"];
    if (currentUserHandle) list.push(currentUserHandle);
    if (currentUserName) list.push(currentUserName);
    return list;
  }, [currentUserHandle, currentUserName]);
  const notificationStatus = useBrowserNotificationStatus();
  const notificationPrefs = useNotificationPreferences();
  const [requestingNotify, setRequestingNotify] = useState(false);
  const workspaceMembersByUserId = useMemo(() => {
    const map = new Map<string, WorkspaceMemberItem>();
    for (const member of workspaceMembers) {
      map.set(member.userId, member);
    }
    return map;
  }, [workspaceMembers]);

  const mentionTriggers = useMemo<readonly ComposerTrigger[]>(() => {
    const items: ComposerItemValue[] = room.members.map((member) => {
      const wsMember =
        member.kind === "human" ? workspaceMembersByUserId.get(member.id) : undefined;
      return {
        id: member.id,
        label: member.handle,
        description:
          member.kind === "agent"
            ? `${member.name}${member.role ? ` · ${member.role}` : " · AI 智能体"}`
            : (wsMember?.name ?? member.name),
        icon:
          member.kind === "human" ? (
            <UserAvatar
              name={wsMember?.name ?? member.name}
              avatar={wsMember?.avatar ?? member.avatar}
              avatarText={wsMember?.avatarText ?? member.avatarText}
              avatarTone={wsMember?.avatarTone ?? member.avatarTone}
              decorative
              className="size-5 shrink-0"
              fallbackClassName="text-[10px]"
            />
          ) : isKovaAgentIdentity(member) ? (
            <KovaAvatar className="size-5" />
          ) : undefined,
        kind: member.kind,
        data: wsMember?.name ?? member.name,
      };
    });
    return [
      {
        character: "@",
        items,
      },
    ];
  }, [room.members, workspaceMembersByUserId]);

  const [scrolledAwayBase, setScrolledAwayBase] = useState<{
    roomId: string;
    baseCount: number;
  } | null>(null);
  const layoutKey = `${room.id}:${messages.length}:${streaming?.content.length ?? 0}:${streaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: messages.length + (streaming ? 1 : 0),
    layoutKey,
    onReachEnd: () => setScrolledAwayBase(null),
    onLeaveEnd: () =>
      setScrolledAwayBase((prev) =>
        prev && prev.roomId === room.id ? prev : { roomId: room.id, baseCount: messages.length }
      ),
  });

  const scrolledUpNewCount =
    scroll.showJump && scrolledAwayBase?.roomId === room.id
      ? messages
          .slice(scrolledAwayBase.baseCount)
          .filter((m) => !currentUserId || m.senderId !== currentUserId).length
      : 0;

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  const handleSendPrompt = (
    text: string,
    value: ComposerValue,
    attachments: MessageAttachment[]
  ): Promise<void> => {
    const extractedMentions = new Set<string>();
    for (const part of value) {
      if (part.type === "mention") {
        extractedMentions.add(part.label);
      }
    }
    for (const member of room.members) {
      const candidates =
        member.kind === "human"
          ? [
              member.handle,
              member.name,
              workspaceMembersByUserId.get(member.id)?.name ?? "",
            ].filter(Boolean)
          : [member.handle];
      for (const candidate of candidates) {
        const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (
          new RegExp(`(^|\\s)@${escaped}(?=$|[\\s,，.。!！?？:：;；、)）\\]】])`, "i").test(text)
        ) {
          extractedMentions.add(member.handle);
        }
      }
    }
    if (
      /(^|\s)@(?:all|everyone|所有人|全体成员)(?=$|[\s,，.。!！?？:：;；、)）\]】])/i.test(text)
    ) {
      extractedMentions.add("all");
    }

    const replyId = replyTarget?.id;
    setReplyTarget(null);
    scroll.scrollToLatest();
    return onSendMessage({
      content: text,
      mentions: Array.from(extractedMentions),
      attachmentFileIds: attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined,
      replyToMessageId: replyId,
    });
  };

  const handleReset = async (): Promise<void> => {
    if (isBusy) return;
    await onResetRoom();
  };

  const handleToggleHeaderTab = (tab: RoomSidePanelTab): void => {
    setPanelMode(activePanelTab === tab ? null : { kind: "tab", tab });
  };

  const handleOpenThread = (threadId: string): void => {
    if (!isOwnThread(threadsById[threadId])) return;
    setPanelMode((prev) =>
      prev?.kind === "thread" && prev.threadId === threadId ? null : { kind: "thread", threadId }
    );
  };

  const handleOpenThreadExplicit = (threadId: string): void => {
    if (!isOwnThread(threadsById[threadId])) return;
    setPanelMode({ kind: "thread", threadId });
  };

  const handlePromoteToThread = async (messageId: string): Promise<void> => {
    const res = await onPromoteMessageToThread(messageId);
    if (res.ok && res.thread) {
      setPanelMode({ kind: "thread", threadId: res.thread.id });
    }
  };

  const handleJumpToMessage = (messageId: string): void => {
    scrollToMessage(messageId);
    if (!isDesktop) {
      setPanelMode(null);
    }
  };

  const handleOpenRoomTask = (task: TaskItem): void => {
    onOpenTask(task);
    if (!isDesktop) {
      setPanelMode(null);
    }
  };

  const handleMentionMember = (member: RoomMember): void => {
    const nextParts = [...draft];
    const last = nextParts[nextParts.length - 1];
    if (last && (last.type !== "text" || (last.text.length > 0 && !/\s$/.test(last.text)))) {
      nextParts.push({ type: "text", text: " " });
    }
    nextParts.push(
      {
        type: "mention",
        id: member.id,
        label: member.handle,
        trigger: "@",
        kind: member.kind,
        data: member.name,
      },
      { type: "text", text: " " }
    );
    onDraftChange(nextParts);
    if (!isDesktop) {
      setPanelMode(null);
    }
  };

  const headerActions: {
    id: Exclude<RoomSidePanelTab, "tasks">;
    label: string;
    icon: ReactElement;
    hasDot?: boolean;
  }[] = [
    {
      id: "announcement",
      label: "群公告",
      icon: <MegaphoneIcon aria-hidden="true" className="size-3.5" />,
      hasDot: Boolean(room.announcement),
    },
    {
      id: "history",
      label: "历史信息",
      icon: <HistoryIcon aria-hidden="true" className="size-3.5" />,
    },
    {
      id: "members",
      label: "添加成员",
      icon: <UserPlusIcon aria-hidden="true" className="size-3.5" />,
    },
    {
      id: "settings",
      label: "群设置",
      icon: <Settings2Icon aria-hidden="true" className="size-3.5" />,
    },
  ];

  const sidePanelElement =
    activePanelMode?.kind === "thread" && activeThread ? (
      (() => {
        const execProps = getThreadExecutionProps(activeThread.id);
        return (
          <RoomThreadPanel
            key={activeThread.id}
            room={room}
            thread={activeThread}
            teamTasks={teamTasksByThread[activeThread.id] ?? []}
            messages={threadMessagesByThread[activeThread.id] ?? []}
            isLoadingMessages={Boolean(loadingByThread?.[activeThread.id])}
            streaming={streamingByThread[activeThread.id] ?? null}
            streamingByTeamTask={streamingByTeamTask}
            errorBanner={errorByThread[activeThread.id] ?? null}
            errorByTeamTask={errorByTeamTask}
            currentUserId={currentUserId}
            providers={execProps.providers}
            prefs={execProps.prefs}
            enabledWorkspaceConnectorIds={execProps.enabledWorkspaceConnectorIds}
            contextUsage={execProps.contextUsage}
            draft={draftsByThread[activeThread.id] ?? []}
            onDraftChange={(val) => onThreadDraftChange(activeThread.id, val)}
            onSelectModelAndThinking={execProps.onSelectModelAndThinking}
            onToggleConnector={execProps.onToggleConnector}
            onRunPiCommand={execProps.onRunPiCommand}
            onSendMessage={(content, attachmentFileIds) =>
              onSendThreadMessage(activeThread.id, content, attachmentFileIds)
            }
            onAbortStreaming={() => onAbortThreadStreaming(activeThread.id)}
            onPreviewShare={() => onPreviewThreadShare(activeThread.id)}
            onPublishShare={(content) => onPublishThreadShare(activeThread.id, content)}
            onOpenSettingsTab={execProps.onOpenSettingsTab}
            onJumpToTriggerMessage={handleJumpToMessage}
            onRetryLoad={() => void onLoadThreadMessages(activeThread.id)}
            onOpenInTab={
              onOpenThreadInTab
                ? () => {
                    onOpenThreadInTab(activeThread.id);
                    setPanelMode(null);
                  }
                : undefined
            }
            onClose={() => setPanelMode(null)}
          />
        );
      })()
    ) : activePanelTab !== null ? (
      <RoomSidePanel
        tab={activePanelTab}
        onTabChange={(nextTab) => setPanelMode({ kind: "tab", tab: nextTab })}
        onClose={() => setPanelMode(null)}
        room={room}
        messages={messages}
        tasks={roomTasks}
        sessionCountByTaskId={sessionCountByTaskId}
        defaultAssigneeName={defaultAssigneeName}
        currentUserId={currentUserId}
        currentRole={currentRole}
        canDeleteRoom={canDeleteRoom}
        isBusy={isBusy}
        workspaceAgents={workspaceAgents}
        workspaceMachines={workspaceMachines}
        workspaceMembers={workspaceMembers}
        onOpenTask={handleOpenRoomTask}
        onCreateTask={onCreateTask}
        onUpdateTaskStatus={(taskId, status) => onUpdateTask(taskId, { status })}
        onJumpToMessage={handleJumpToMessage}
        onMentionMember={handleMentionMember}
        onUpdateRoom={onUpdateRoom}
        onUpdateMyRoomPreferences={onUpdateMyRoomPreferences}
        onResetRoom={onResetRoom}
        onDeleteRoom={onDeleteRoom}
        onAddMember={onAddRoomMember}
        onRemoveMember={onRemoveRoomMember}
        onOpenSettingsTab={onOpenSettingsTab}
      />
    ) : null;

  return (
    <section
      aria-label={`群聊 ${room.name}`}
      className="flex h-full min-w-0 flex-1 flex-col bg-popover"
    >
      {/* Clean Full-Width Chat Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <HashIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-semibold text-foreground">{room.name}</h1>
          {room.description && (
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              · {room.description}
            </span>
          )}
        </div>

        <nav aria-label="群聊功能栏" className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-pressed={activePanelTab === "tasks"}
            onClick={() => handleToggleHeaderTab("tasks")}
            className={cn(
              "inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
              activePanelTab === "tasks"
                ? "bg-accent text-foreground shadow-2xs"
                : "text-muted-foreground hover:bg-accent/55 hover:text-foreground"
            )}
          >
            <ClipboardCheckIcon aria-hidden="true" className="size-3.5" />
            <span className="hidden sm:inline">任务</span>
            {roomTasks.length > 0 && (
              <span
                className={cn(
                  "py-0.2 rounded-full px-1.5 font-mono text-[10px] tabular-nums",
                  activePanelTab === "tasks"
                    ? "bg-background/85 text-foreground"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {roomTasks.length}
              </span>
            )}
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border/80" />

          {headerActions.map((action) => {
            const isActive = activePanelTab === action.id;
            return (
              <button
                key={action.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleToggleHeaderTab(action.id)}
                className={cn(
                  "relative inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
                  isActive
                    ? "bg-accent text-foreground shadow-2xs"
                    : "text-muted-foreground hover:bg-accent/55 hover:text-foreground"
                )}
              >
                {action.icon}
                <span className="hidden sm:inline">{action.label}</span>
                {action.hasDot && (
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Browser Desktop Notification Opt-in Banner */}
      {notificationStatus === "default" && !notificationPrefs.promptDismissed && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/25 bg-amber-500/[0.08] px-5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-amber-900 dark:text-amber-200">
            <BellRingIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span className="truncate">
              建议开启浏览器桌面通知，切换窗口或标签页时也能第一时间收到群聊消息提醒
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={requestingNotify}
              onClick={async () => {
                if (requestingNotify) return;
                setRequestingNotify(true);
                try {
                  const next = await requestBrowserNotificationPermission();
                  if (next === "granted") {
                    playNotificationChime(false);
                    showBrowserRoomNotification({
                      roomId: "kova-banner-test",
                      roomName: room.name,
                      senderName: "kova",
                      body: "桌面通知已开启！有新消息时会第一时间提醒你。",
                      isMentioned: false,
                      force: true,
                    });
                  }
                } finally {
                  setRequestingNotify(false);
                }
              }}
              className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-60"
            >
              {requestingNotify ? "开启中…" : "立即开启"}
            </button>
            <button
              type="button"
              aria-label="暂不提示开启桌面通知"
              title="暂不提示"
              onClick={() => updateNotificationPreferences({ promptDismissed: true })}
              className="flex size-6 items-center justify-center rounded-md text-amber-800/75 transition-colors hover:bg-amber-500/15 hover:text-amber-900 dark:text-amber-200/75 dark:hover:text-amber-100"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Split Workspace: Conversation Feed (Left) + Docked Side Panel (Right) */}
      <div ref={splitContainerRef} className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Spacious Centered Conversation Feed (@coss/chat) */}
          <ChatConversation
            scroll={scroll}
            label={`${room.name} 对话记录`}
            jumpLabel={
              scrolledUpNewCount > 0 ? `${scrolledUpNewCount} 条新消息 · 跳到最新` : "跳到最新消息"
            }
            jumpButtonClassName={
              scrolledUpNewCount > 0
                ? "border-rose-500/50 bg-rose-500 text-white shadow-md hover:bg-rose-600 hover:text-white"
                : undefined
            }
            contentClassName="px-5 pb-6"
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col pt-4">
              {messages.length === 0 && !streaming && (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <BotIcon className="size-5" />
                  </div>
                  <p className="text-sm font-medium text-foreground">开始在「{room.name}」中聊天</p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    直接发消息与 Kova 或群内智能体对话，支持输入 @ 唤起成员提及。
                  </p>
                </div>
              )}

              {messages.map((message, index) => {
                const prev = index > 0 ? messages[index - 1] : null;
                const next = index < messages.length - 1 ? messages[index + 1] : null;
                const currentDay = getDayKey(message.createdAt);
                const prevDay = prev ? getDayKey(prev.createdAt) : null;
                const showDatePill = currentDay !== prevDay;

                const isOutgoing = currentUserId
                  ? message.senderKind === "human" && message.senderId === currentUserId
                  : message.senderKind === "human";
                const showUnreadDivider = unreadDivider?.firstMessageId === message.id;
                const mentionsCurrentUser =
                  !isOutgoing &&
                  doesMessageMentionUser(message, {
                    handle: currentUserHandle,
                    name: currentUserName,
                  });
                const groupedWithPrev =
                  !showDatePill &&
                  !showUnreadDivider &&
                  prev !== null &&
                  prev.senderId === message.senderId;
                const isLastInGroup =
                  next === null ||
                  next.senderId !== message.senderId ||
                  getDayKey(next.createdAt) !== currentDay;

                const member = room.members.find((m) => m.id === message.senderId);
                const avatarText = member?.avatarText ?? message.senderName.slice(0, 2);
                const linkedThread = message.threadId ? threadsById[message.threadId] : undefined;

                if (message.messageType === "thread_card" && message.threadId) {
                  const isThreadDeleted = !linkedThread;
                  const canAccessThread = isOwnThread(linkedThread);
                  const creatorName = linkedThread?.createdByName || message.replyTo?.senderName;
                  const isTeamCard = linkedThread?.kind === "team";
                  const cardTeamTasks = isTeamCard
                    ? (teamTasksByThread[message.threadId] ?? [])
                    : [];
                  const threadStream = canAccessThread
                    ? streamingByThread[message.threadId]
                    : undefined;
                  const hasRunningWorker = cardTeamTasks.some(
                    (t) =>
                      t.status === "running" ||
                      t.status === "queued" ||
                      Boolean(canAccessThread && streamingByTeamTask[t.id])
                  );
                  const isThreadRunning =
                    !isThreadDeleted &&
                    (linkedThread?.status === "running" ||
                      Boolean(threadStream) ||
                      hasRunningWorker);
                  const isThreadFailed =
                    !isThreadDeleted &&
                    !isThreadRunning &&
                    (linkedThread?.status === "failed" ||
                      linkedThread?.teamPhase === "waiting_human");
                  const isThreadShared = Boolean(linkedThread?.sharedMessageId);
                  const completedSubtasks = cardTeamTasks.filter(
                    (t) => t.status === "completed"
                  ).length;
                  const effectiveSubtasks = cardTeamTasks.filter(
                    (t) => t.status !== "cancelled"
                  ).length;
                  const activeTool = threadStream?.toolCalls.find((tc) => tc.status === "running");
                  const liveStatus = isThreadDeleted
                    ? "该二级会话已被发起人删除，如需可从原消息重新发起"
                    : isThreadRunning
                      ? isTeamCard && effectiveSubtasks > 0
                        ? `并行协作中 · ${completedSubtasks}/${effectiveSubtasks} 完成`
                        : canAccessThread && activeTool
                          ? `正在执行 ${activeTool.name.replace(/^mcp__kova__/, "")}…`
                          : (canAccessThread ? linkedThread?.statusSummary : undefined) ||
                            "正在处理中…"
                      : isThreadFailed
                        ? canAccessThread
                          ? linkedThread?.error || linkedThread?.statusSummary || "执行失败"
                          : linkedThread?.teamPhase === "waiting_human"
                            ? "等待发起人处理"
                            : "执行失败"
                        : isThreadShared
                          ? "已将总结分享到群聊"
                          : canAccessThread
                            ? linkedThread?.statusSummary || "已完成处理，点击查看详情"
                            : "已完成处理，等待发起人分享";

                  const cardHeaderContent = (
                    <>
                      <div className="relative flex size-9 shrink-0 items-center justify-center rounded-full">
                        {isThreadRunning ? (
                          <span
                            aria-hidden="true"
                            className="absolute inset-0 rounded-full bg-[conic-gradient(from_0deg,theme(colors.violet.500),theme(colors.sky.400),theme(colors.emerald.400),theme(colors.violet.500))] p-[2px] motion-safe:animate-spin"
                          >
                            <span className="block size-full rounded-full bg-background" />
                          </span>
                        ) : (
                          <span
                            aria-hidden="true"
                            className={cn(
                              "absolute inset-0 rounded-full border-2",
                              isThreadDeleted
                                ? "border-dashed border-border/70"
                                : isThreadFailed
                                  ? "border-destructive/75"
                                  : isThreadShared
                                    ? "border-border"
                                    : "border-emerald-500/75"
                            )}
                          />
                        )}
                        {isTeamCard ? (
                          <span className="relative flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 text-white">
                            <UsersIcon aria-hidden="true" className="size-3.5" />
                          </span>
                        ) : member?.agentSource === "runtime" ||
                          linkedThread?.agentSource === "runtime" ? (
                          <span className="relative flex size-7 items-center justify-center rounded-full bg-background">
                            <ProductBrandIcon
                              hint={linkedThread?.brandHint ?? member?.brandHint}
                              className="size-4"
                            />
                          </span>
                        ) : isKovaAgentIdentity(member) ||
                          isKovaAgentIdentity({
                            id: linkedThread?.agentMemberId,
                            handle: linkedThread?.agentHandle,
                            name: linkedThread?.agentName,
                            agentSource: linkedThread?.agentSource,
                          }) ? (
                          <KovaAvatar className="relative size-7" />
                        ) : (
                          <span className="relative flex size-7 items-center justify-center rounded-full bg-violet-500/15 text-[10px] font-semibold text-violet-700 dark:text-violet-200">
                            {avatarText.slice(0, 2)}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">
                            {linkedThread?.title || message.content}
                          </span>
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                              isThreadDeleted
                                ? "bg-muted text-muted-foreground"
                                : isThreadRunning
                                  ? "bg-violet-500/12 text-violet-600 dark:text-violet-300"
                                  : isThreadFailed
                                    ? "bg-destructive/12 text-destructive"
                                    : isThreadShared
                                      ? "bg-muted text-muted-foreground"
                                      : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            )}
                          >
                            {isThreadDeleted ? (
                              <Trash2Icon aria-hidden="true" className="size-2.5" />
                            ) : isThreadRunning ? (
                              <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
                            ) : isThreadFailed ? (
                              <AlertCircleIcon aria-hidden="true" className="size-2.5" />
                            ) : (
                              <CheckCircle2Icon aria-hidden="true" className="size-2.5" />
                            )}
                            <span>
                              {isThreadDeleted
                                ? "已删除"
                                : isThreadRunning
                                  ? isTeamCard && effectiveSubtasks > 0
                                    ? `${completedSubtasks}/${effectiveSubtasks}`
                                    : "执行中"
                                  : isThreadFailed
                                    ? linkedThread?.teamPhase === "waiting_human"
                                      ? "需处理"
                                      : "失败"
                                    : isThreadShared
                                      ? "已分享"
                                      : "已完成"}
                            </span>
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          {!isThreadDeleted && !canAccessThread && creatorName && (
                            <>
                              <span className="shrink-0 font-medium text-foreground/75">
                                {creatorName} 发起
                              </span>
                              <span>·</span>
                            </>
                          )}
                          <span className="shrink-0 font-medium text-foreground/75">
                            {isTeamCard ? "Agent Team · Kova" : message.senderName}
                          </span>
                          <span>·</span>
                          <span className="truncate">{liveStatus}</span>
                        </div>
                      </div>

                      {isThreadDeleted ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-border/70 bg-muted/25 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                          <span>已删除</span>
                        </span>
                      ) : canAccessThread ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted">
                          <span>{isTeamCard ? "协作空间" : "进入会话"}</span>
                          <ArrowRightIcon aria-hidden="true" className="size-3" />
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border/70 bg-muted/35 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                          <LockIcon aria-hidden="true" className="size-3" />
                          <span>仅发起人可查看</span>
                        </span>
                      )}
                    </>
                  );

                  const teamSubtasksContent = (
                    <>
                      {cardTeamTasks.slice(0, 4).map((task) => {
                        const taskBusy =
                          task.status === "running" ||
                          task.status === "queued" ||
                          Boolean(canAccessThread && streamingByTeamTask[task.id]);
                        return (
                          <div key={task.id} className="flex items-center gap-2 text-[11px]">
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
                                className="size-3 shrink-0 text-muted-foreground/55"
                              />
                            )}
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              T{task.seq}
                            </span>
                            <span className="shrink-0 font-medium text-foreground/85">
                              {task.assigneeName}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">
                              {task.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted-foreground/80">
                              {taskBusy
                                ? "执行中"
                                : task.status === "completed"
                                  ? "完成"
                                  : task.status === "failed"
                                    ? "失败"
                                    : task.status === "blocked"
                                      ? "受阻"
                                      : task.status === "cancelled"
                                        ? "取消"
                                        : "待开始"}
                            </span>
                          </div>
                        );
                      })}
                      {cardTeamTasks.length > 4 && (
                        <div className="pl-5 text-[10.5px] text-muted-foreground">
                          还有 {cardTeamTasks.length - 4} 项子任务…
                        </div>
                      )}
                    </>
                  );

                  return (
                    <Fragment key={message.id}>
                      {showDatePill && (
                        <div className={cn("mb-4", index > 0 && "mt-5")}>
                          <ChatDatePill>{formatDatePillLabel(message.createdAt)}</ChatDatePill>
                        </div>
                      )}
                      {showUnreadDivider && (
                        <ChatUnreadDivider className="text-rose-600 dark:text-rose-400">
                          <span>以下为 {unreadDivider.count} 条未读消息</span>
                        </ChatUnreadDivider>
                      )}
                      <div
                        ref={(el) => {
                          if (el) messageNodeMapRef.current.set(message.id, el);
                          else messageNodeMapRef.current.delete(message.id);
                        }}
                        className={cn(
                          "pt-2",
                          effectiveHighlightedMsgId === message.id &&
                            "-mx-2 rounded-xl bg-amber-500/10 px-2"
                        )}
                      >
                        <div
                          className={cn(
                            "ml-9 max-w-xl rounded-2xl border bg-background/90 p-3 shadow-2xs transition-all",
                            isThreadDeleted
                              ? "border-dashed border-border/75 bg-muted/20 opacity-80"
                              : canAccessThread && activeThreadId === message.threadId
                                ? "border-foreground/35 ring-1 ring-foreground/15"
                                : isThreadRunning
                                  ? "border-violet-500/30 bg-violet-500/[0.03]"
                                  : isThreadFailed
                                    ? "border-destructive/35 bg-destructive/[0.03]"
                                    : canAccessThread
                                      ? "border-border/85 hover:border-foreground/25"
                                      : "border-border/80 bg-muted/20"
                          )}
                        >
                          {message.replyTo && (
                            <button
                              type="button"
                              onClick={() => scrollToMessage(message.replyTo!.id)}
                              className="mb-2 flex w-full items-center gap-1.5 rounded-lg bg-muted/55 px-2.5 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted"
                            >
                              <ReplyIcon aria-hidden="true" className="size-3 shrink-0" />
                              <span className="shrink-0 font-medium text-foreground/80">
                                {message.replyTo.senderName}
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                {message.replyTo.content}
                              </span>
                            </button>
                          )}

                          {canAccessThread ? (
                            <button
                              type="button"
                              onClick={() => handleOpenThreadExplicit(message.threadId!)}
                              className="flex w-full items-center gap-3 text-left"
                            >
                              {cardHeaderContent}
                            </button>
                          ) : (
                            <div className="flex w-full items-center gap-3 text-left">
                              {cardHeaderContent}
                            </div>
                          )}

                          {isTeamCard &&
                            cardTeamTasks.length > 0 &&
                            (canAccessThread ? (
                              <button
                                type="button"
                                onClick={() => handleOpenThreadExplicit(message.threadId!)}
                                className="mt-2.5 block w-full space-y-1.5 border-t pt-2.5 text-left"
                              >
                                {teamSubtasksContent}
                              </button>
                            ) : (
                              <div className="mt-2.5 block w-full space-y-1.5 border-t pt-2.5 text-left">
                                {teamSubtasksContent}
                              </div>
                            ))}
                        </div>
                      </div>
                    </Fragment>
                  );
                }

                return (
                  <Fragment key={message.id}>
                    {showDatePill && (
                      <div className={cn("mb-4", index > 0 && "mt-5")}>
                        <ChatDatePill>{formatDatePillLabel(message.createdAt)}</ChatDatePill>
                      </div>
                    )}
                    {showUnreadDivider && (
                      <ChatUnreadDivider className="text-rose-600 dark:text-rose-400">
                        <span>以下为 {unreadDivider.count} 条未读消息</span>
                      </ChatUnreadDivider>
                    )}

                    <div
                      ref={(el) => {
                        if (el) messageNodeMapRef.current.set(message.id, el);
                        else messageNodeMapRef.current.delete(message.id);
                      }}
                      className={cn(
                        "group/msg relative rounded-xl transition-colors",
                        showDatePill || showUnreadDivider
                          ? ""
                          : groupedWithPrev
                            ? "pt-1"
                            : "pt-3.5",
                        mentionsCurrentUser &&
                          "-mx-2 border-l-2 border-l-amber-500 bg-amber-500/[0.06] px-2 pb-1",
                        effectiveHighlightedMsgId === message.id && "-mx-2 bg-amber-500/10 px-2"
                      )}
                    >
                      {/* Hover Quick Message Actions */}
                      <div
                        className={cn(
                          "pointer-events-none absolute top-1 z-10 flex items-center gap-0.5 rounded-lg border bg-background/95 p-0.5 opacity-0 shadow-xs transition-opacity group-hover/msg:pointer-events-auto group-hover/msg:opacity-100",
                          isOutgoing ? "left-0" : "right-0"
                        )}
                      >
                        <button
                          type="button"
                          title="引用回复"
                          aria-label="引用回复"
                          onClick={() => setReplyTarget(message)}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <ReplyIcon aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title="在二级会话中继续聊"
                          aria-label="在二级会话中继续聊"
                          onClick={() => void handlePromoteToThread(message.id)}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title="转为看板任务"
                          aria-label="转为看板任务"
                          onClick={() => void onConvertMessageToTask(message)}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <ClipboardPlusIcon aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title="复制内容"
                          aria-label="复制内容"
                          onClick={() => void handleCopyMessage(message)}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {copiedId === message.id ? (
                            <CheckIcon aria-hidden="true" className="size-3.5 text-emerald-600" />
                          ) : (
                            <CopyIcon aria-hidden="true" className="size-3.5" />
                          )}
                        </button>
                        {(isOutgoing ||
                          hasWorkspacePermission(currentRole, "room:delete_any_message")) && (
                          <button
                            type="button"
                            title="撤回/删除消息"
                            aria-label="撤回/删除消息"
                            onClick={() => void onDeleteMessage(message.id)}
                            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2Icon aria-hidden="true" className="size-3.5" />
                          </button>
                        )}
                      </div>

                      <ChatMessage
                        side={isOutgoing ? "outgoing" : "incoming"}
                        grouped={groupedWithPrev}
                        author={
                          !isOutgoing ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span>{message.senderName}</span>
                              {mentionsCurrentUser && (
                                <span className="rounded bg-amber-500/20 px-1 py-px text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                  @提及你
                                </span>
                              )}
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
                            member?.agentSource === "runtime" ? (
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-background">
                                <ProductBrandIcon hint={member.brandHint} className="size-4" />
                              </span>
                            ) : message.senderKind === "human" ? (
                              (() => {
                                const wsMember = workspaceMembersByUserId.get(message.senderId);
                                return (
                                  <UserAvatar
                                    name={wsMember?.name ?? member?.name ?? message.senderName}
                                    avatar={wsMember?.avatar ?? member?.avatar}
                                    avatarText={wsMember?.avatarText ?? avatarText}
                                    avatarTone={wsMember?.avatarTone ?? member?.avatarTone}
                                    decorative
                                    className="size-7"
                                    fallbackClassName="text-[11px]"
                                  />
                                );
                              })()
                            ) : isKovaAgentIdentity(member) ||
                              isKovaAgentIdentity({
                                id: message.senderId,
                                handle: message.senderHandle,
                                name: message.senderName,
                              }) ? (
                              <KovaAvatar className="size-7" />
                            ) : (
                              <Avatar aria-hidden="true" className="size-7">
                                <AvatarFallback
                                  className={cn(
                                    "text-[11px] font-semibold",
                                    getAvatarToneClass(message.senderKind)
                                  )}
                                >
                                  {avatarText}
                                </AvatarFallback>
                              </Avatar>
                            )
                          ) : undefined
                        }
                        footer={
                          isLastInGroup ? (
                            <span className="text-[11px] text-muted-foreground">
                              {formatMessageTime(message.createdAt)}
                            </span>
                          ) : undefined
                        }
                      >
                        <div className="min-w-0 space-y-2">
                          {message.replyTo && (
                            <button
                              type="button"
                              onClick={() => scrollToMessage(message.replyTo!.id)}
                              className="flex w-full items-start gap-2 rounded-lg border-l-2 border-foreground/30 bg-muted/55 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="font-medium text-foreground/85">
                                  {message.replyTo.senderName}
                                </span>
                                <p className="line-clamp-1 text-[11px] text-muted-foreground">
                                  {message.replyTo.content}
                                </p>
                              </div>
                            </button>
                          )}
                          {(message.thinking ||
                            (message.toolCalls && message.toolCalls.length > 0)) && (
                            <ChatExecutionTrace
                              thinking={message.thinking}
                              toolCalls={message.toolCalls}
                              hasAnswer={Boolean(message.content)}
                            />
                          )}
                          {message.content &&
                            (message.senderKind === "agent" ? (
                              <>
                                <MarkdownContent content={message.content} />
                                <ChatResponseActions content={message.content} />
                              </>
                            ) : (
                              <ChatMessageText
                                text={message.content}
                                mentions={memberHandles}
                                highlightHandles={selfHighlightHandles}
                              />
                            ))}
                          {message.attachments && message.attachments.length > 0 && (
                            <MessageAttachments
                              attachments={message.attachments}
                              align={isOutgoing ? "end" : "start"}
                            />
                          )}
                          {message.messageType === "thread_summary" &&
                            message.threadId &&
                            isOwnThread(linkedThread) && (
                              <div className="pt-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenThreadExplicit(message.threadId!)}
                                  className="inline-flex items-center gap-1 rounded-md border bg-muted/45 px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
                                >
                                  <span>查看完整过程</span>
                                  <ArrowRightIcon aria-hidden="true" className="size-3" />
                                </button>
                              </div>
                            )}
                        </div>
                      </ChatMessage>
                    </div>
                  </Fragment>
                );
              })}

              {/* Live Streaming Assistant Reply */}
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
                        isKovaAgentIdentity({
                          handle: streaming.agentHandle,
                          name: streaming.agentName,
                        }) ? (
                          <KovaAvatar className="size-7" />
                        ) : (
                          <Avatar aria-hidden="true" className="size-7">
                            <AvatarFallback
                              className={cn(
                                "text-[11px] font-semibold",
                                getAvatarToneClass("agent")
                              )}
                            >
                              {(streaming.agentName || "Kv").slice(0, 2)}
                            </AvatarFallback>
                          </Avatar>
                        )
                      }
                    >
                      <div className="min-w-0 space-y-2">
                        <ChatExecutionTrace
                          thinking={streaming.thinking}
                          toolCalls={streaming.toolCalls}
                          isStreaming
                          hasAnswer={Boolean(streaming.content)}
                        />
                        {streaming.content ? (
                          <MarkdownContent content={streaming.content} isStreaming />
                        ) : null}
                      </div>
                    </ChatMessage>
                  ) : (
                    <ChatTypingIndicator label={`${streaming.agentName} 正在思考...`} visible />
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

          {/* Centered Unified Prompt Bar */}
          <div className="shrink-0 px-5 pt-1 pb-4">
            <div className="mx-auto w-full max-w-3xl space-y-1.5">
              {replyTarget && (
                <div className="flex items-center gap-2 rounded-xl border bg-muted/45 px-3 py-1.5 text-xs">
                  <ReplyIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="shrink-0 font-medium text-foreground">
                    回复 {replyTarget.senderName}：
                  </span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {replyTarget.content || "（附件消息）"}
                  </span>
                  <button
                    type="button"
                    aria-label="取消引用回复"
                    onClick={() => setReplyTarget(null)}
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              )}
              <AgentPromptBar
                surface="room"
                workspaceId={room.workspaceId}
                uploadContext={{ roomId: room.id }}
                placeholder={
                  autoReplyAi
                    ? `在「${room.name}」发消息（支持拖拽/粘贴附件 · @ 提及智能体/成员）…`
                    : `在「${room.name}」发消息（输入 @ 唤起智能体回复 · 支持拖拽/粘贴附件）…`
                }
                draft={draft}
                onDraftChange={onDraftChange}
                onSend={(text, value, attachments) => handleSendPrompt(text, value, attachments)}
                isBusy={isBusy}
                allowSendWhileBusy
                onAbort={onAbortStreaming}
                providers={providers}
                prefs={prefs}
                enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
                contextUsage={contextUsage}
                showModelSelector={false}
                extraTriggers={mentionTriggers}
                onSelectModelAndThinking={onSelectModelAndThinking}
                onToggleConnector={onToggleConnector}
                onRunPiCommand={onRunPiCommand}
                onResetSession={handleReset}
                onOpenSettings={(section) => onOpenSettingsTab(section)}
              />
            </div>
          </div>
        </div>

        {/* Layout A: Compact Vertical Avatar Rail for Active / Completed Secondary Threads */}
        <RoomThreadRail
          threads={threads}
          currentUserId={currentUserId}
          teamTasksByThread={teamTasksByThread}
          activeThreadId={activeThreadId}
          streamingByThread={streamingByThread}
          streamingByTeamTask={streamingByTeamTask}
          onSelectThread={handleOpenThread}
          onDismissThread={(threadId) => {
            if (activeThreadId === threadId) {
              setPanelMode(null);
            }
          }}
        />

        {/* Desktop Docked Right Side Panel (Management Tabs OR Secondary Thread Chat) */}
        {isDesktop && sidePanelElement && (
          <aside
            ref={sidePanelRef}
            aria-label={activeThread ? "二级会话工作区" : "群聊右侧协作面板"}
            style={
              sidePanelResize.width !== null ? { width: `${sidePanelResize.width}px` } : undefined
            }
            className={cn(
              "relative hidden shrink-0 border-l bg-background/60 lg:flex lg:flex-col",
              sidePanelResize.width === null &&
                (activeThread?.kind === "team"
                  ? "w-[440px] xl:w-[520px]"
                  : activeThread
                    ? "w-[388px] xl:w-[440px]"
                    : "w-[356px] xl:w-[392px]")
            )}
          >
            {/* Draggable Left-Edge Resize Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖拽调整右侧面板宽度（双击恢复默认）"
              aria-valuemin={sidePanelResize.minWidth}
              aria-valuemax={sidePanelResize.maxWidth}
              aria-valuenow={sidePanelResize.width ?? undefined}
              tabIndex={0}
              title="拖拽调整宽度（双击恢复默认）"
              onPointerDown={sidePanelResize.onResizePointerDown}
              onDoubleClick={sidePanelResize.onResizeDoubleClick}
              onKeyDown={sidePanelResize.onResizeKeyDown}
              className={cn(
                "group/resize absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none select-none focus-visible:outline-none",
                sidePanelResize.isResizing && "z-30"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full transition-colors",
                  sidePanelResize.isResizing
                    ? "bg-primary"
                    : "bg-transparent group-hover/resize:bg-foreground/25 group-focus-visible/resize:bg-ring"
                )}
              />
            </div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {sidePanelElement}
            </div>
          </aside>
        )}
      </div>

      {/* Narrow Screen Drawer Fallback */}
      {!isDesktop && (
        <Drawer
          open={activePanelMode !== null}
          onOpenChange={(open) => {
            if (!open) setPanelMode(null);
          }}
          position="right"
        >
          <DrawerPopup showCloseButton={false} className="overflow-hidden p-0 sm:max-w-md">
            {sidePanelElement}
          </DrawerPopup>
        </Drawer>
      )}
    </section>
  );
}
