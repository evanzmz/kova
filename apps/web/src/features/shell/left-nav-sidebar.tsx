"use client";

import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  HashIcon,
  LaptopIcon,
  LayersIcon,
  LogOutIcon,
  PlusIcon,
  SettingsIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useMemo, useState } from "react";
import { KovaAvatar } from "@/components/shared/kova-mascot";
import { UserAvatar } from "@/components/shared/user-avatar";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckboxGroup } from "@/components/ui/checkbox-group";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CreateAgentDialog } from "@/features/agents/create-agent-dialog";
import { cn } from "@/lib/utils";
import { getLocalCliBrandHint, type AuthUser, type WorkspaceMemberItem } from "@kova/protocol";
import type {
  AgentChatSession,
  AgentChatTargetKind,
  CustomAgentItem,
  PiRuntimeInfo,
  Room,
  RoomThreadItem,
  RuntimeMachineItem,
  RuntimeProvider,
  SettingsSection,
  TaskItem,
  TaskSession,
  Workspace,
} from "@/types/workbench";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { formatRelativeUpdate } from "@/lib/time-utils";

interface SidebarAgentEntry {
  id: string;
  targetKind: AgentChatTargetKind;
  targetId: string;
  targetKey: string;
  tabId: string;
  name: string;
  subtitle?: string;
  brandHint: string | null;
  avatarText?: string;
  avatarTone?: CustomAgentItem["avatarTone"];
  shareStatus?: CustomAgentItem["shareStatus"];
  isOnlineDot?: boolean;
  isStreaming: boolean;
}

function getAgentToneDotClass(tone?: CustomAgentItem["avatarTone"]): string {
  switch (tone) {
    case "blue":
      return "bg-blue-600 text-white";
    case "emerald":
      return "bg-emerald-600 text-white";
    case "amber":
      return "bg-amber-600 text-white";
    case "neutral":
      return "bg-foreground text-background";
    case "violet":
    default:
      return "bg-violet-600 text-white";
  }
}

type RecentSessionEntry =
  | {
      kind: "task";
      id: string;
      tabId: string;
      title: string;
      sourceDetail: string;
      tooltip: string;
      updatedAt: string;
      isStreaming: boolean;
      isFailed: false;
      task: TaskItem;
      sessionId: string;
    }
  | {
      kind: "room_thread";
      id: string;
      roomId: string;
      threadId: string;
      threadKind: RoomThreadItem["kind"];
      title: string;
      sourceDetail: string;
      tooltip: string;
      updatedAt: string;
      isStreaming: boolean;
      isFailed: boolean;
    }
  | {
      kind: "agent_chat";
      id: string;
      targetKind: AgentChatTargetKind;
      targetId: string;
      targetKey: string;
      sessionId: string;
      tabId: string;
      title: string;
      sourceDetail: string;
      tooltip: string;
      updatedAt: string;
      brandHint: string | null;
      avatarText?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
      isStreaming: boolean;
      isFailed: false;
    };

function resolveRuntimeBrandHint(
  provider: RuntimeProvider,
  piInfo: PiRuntimeInfo | null
): string | null {
  if (provider === "cloud-harness") {
    return piInfo?.provider ?? piInfo?.model ?? "pi";
  }
  return getLocalCliBrandHint(provider);
}

interface LeftNavSidebarProps {
  currentUser: AuthUser | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  workspaceMembers: WorkspaceMemberItem[];
  rooms: Room[];
  threadsByRoom: Record<string, RoomThreadItem[]>;
  customAgents: CustomAgentItem[];
  agentChatSessions: AgentChatSession[];
  activeAgentSessionByTarget?: Record<string, string>;
  taskSessions: TaskSession[];
  tasksById: Record<string, TaskItem>;
  runtimeMachines: RuntimeMachineItem[];
  activeTabId: string;
  activeRoomThreadId?: string | null;
  taskCount: number;
  fileCount: number;
  unreadByRoom: Record<string, { count: number; hasMention: boolean }>;
  unreadByWorkspace: Record<string, { count: number; hasMention: boolean }>;
  streamingRoomIds: ReadonlySet<string>;
  streamingRoomThreadIds: ReadonlySet<string>;
  streamingTaskSessionIds: ReadonlySet<string>;
  streamingAgentSessionIds: ReadonlySet<string>;
  streamingAgentChatKeys: ReadonlySet<string>;
  secretaryStreaming: boolean;
  piInfo: PiRuntimeInfo | null;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (input: { name: string; keyPrefix?: string }) => Promise<void>;
  onOpenSecretaryTab: () => void;
  onOpenSettingsTab: (section?: SettingsSection) => void;
  onOpenBoardTab: () => void;
  onOpenFilesTab: () => void;
  onOpenRoomTab: (roomId: string) => void;
  onOpenRoomThread: (roomId: string, threadId: string) => void;
  onOpenAgentTab: (targetKind: AgentChatTargetKind, targetId: string, sessionId?: string) => void;
  onOpenTaskSessionTab: (task: TaskItem, sessionId: string) => void;
  onDeleteTaskSession: (sessionId: string) => Promise<boolean>;
  onDeleteRoomThread: (roomId: string, threadId: string) => Promise<boolean>;
  onDeleteAgentChatSession: (targetKey: string, sessionId: string) => Promise<boolean>;
  onCreateRoom: (input: {
    name: string;
    description?: string;
    memberUserIds?: string[];
  }) => Promise<void>;
  onCreateCustomAgent: (input: {
    name: string;
    handle?: string;
    role?: string;
    systemPrompt?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => Promise<void>;
}

export function LeftNavSidebar({
  currentUser,
  workspaces,
  activeWorkspace,
  workspaceMembers,
  rooms,
  threadsByRoom,
  customAgents,
  agentChatSessions,
  activeAgentSessionByTarget = {},
  taskSessions,
  tasksById,
  runtimeMachines,
  activeTabId,
  activeRoomThreadId,
  taskCount,
  fileCount,
  unreadByRoom,
  unreadByWorkspace,
  streamingRoomIds,
  streamingRoomThreadIds,
  streamingTaskSessionIds,
  streamingAgentSessionIds,
  streamingAgentChatKeys,
  secretaryStreaming,
  piInfo,
  onSelectWorkspace,
  onCreateWorkspace,
  onOpenSecretaryTab,
  onOpenSettingsTab,
  onOpenBoardTab,
  onOpenFilesTab,
  onOpenRoomTab,
  onOpenRoomThread,
  onOpenAgentTab,
  onOpenTaskSessionTab,
  onDeleteTaskSession,
  onDeleteRoomThread,
  onDeleteAgentChatSession,
  onCreateRoom,
  onCreateCustomAgent,
  onLogout,
}: LeftNavSidebarProps): ReactElement {
  const [wsDialogOpen, setWsDialogOpen] = useState(false);
  const [wsName, setWsName] = useState("");
  const [wsPrefix, setWsPrefix] = useState("");
  const [wsSubmitting, setWsSubmitting] = useState(false);

  const [roomDialogOpen, setRoomDialogOpen] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomDesc, setRoomDesc] = useState("");
  const [selectedRoomMemberIds, setSelectedRoomMemberIds] = useState<string[]>([]);
  const [roomSubmitting, setRoomSubmitting] = useState(false);

  const invitableWorkspaceMembers = useMemo(
    () => workspaceMembers.filter((m) => !currentUser || m.userId !== currentUser.id),
    [workspaceMembers, currentUser]
  );

  const [agentDialogOpen, setAgentDialogOpen] = useState(false);
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<RecentSessionEntry | null>(null);
  const [deletingRecent, setDeletingRecent] = useState(false);

  const [roomsOpen, setRoomsOpen] = useState(true);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [recentExpandedAll, setRecentExpandedAll] = useState(false);

  const RECENT_VISIBLE_LIMIT = 10;

  const recentEntries = useMemo<RecentSessionEntry[]>(() => {
    const list: RecentSessionEntry[] = [];

    // 1. Current user's own task sessions
    for (const session of taskSessions) {
      if (currentUser && session.createdByUserId && session.createdByUserId !== currentUser.id) {
        continue;
      }
      const task = tasksById[session.taskId];
      if (!task) continue;
      const last = session.messages[session.messages.length - 1];
      const isStreaming = streamingTaskSessionIds.has(session.id);
      const updatedAt = last?.createdAt ?? session.updatedAt;
      list.push({
        kind: "task",
        id: `ts:${session.id}`,
        tabId: `task-session:${session.id}`,
        title: task.title,
        sourceDetail: `${task.code} · ${session.title}`,
        tooltip: `任务 · ${task.code} · ${task.title}（${session.title}）`,
        updatedAt,
        isStreaming,
        isFailed: false,
        task,
        sessionId: session.id,
      });
    }

    // 2. Current user's own group chat secondary threads
    for (const room of rooms) {
      const threads = threadsByRoom[room.id] ?? [];
      for (const thread of threads) {
        if (currentUser && thread.createdByUserId !== currentUser.id) continue;
        const isStreaming = streamingRoomThreadIds.has(thread.id);
        const isFailed =
          !isStreaming && (thread.status === "failed" || thread.teamPhase === "waiting_human");
        const updatedAt = thread.updatedAt || thread.createdAt;
        const actorLabel = thread.kind === "team" ? "Agent Team" : thread.agentName;
        list.push({
          kind: "room_thread",
          id: `rt:${thread.id}`,
          roomId: room.id,
          threadId: thread.id,
          threadKind: thread.kind,
          title: thread.title,
          sourceDetail: `#${room.name} · ${actorLabel}`,
          tooltip: `群聊 · #${room.name} · ${actorLabel} · ${thread.title}`,
          updatedAt,
          isStreaming,
          isFailed,
        });
      }
    }

    // 3. Direct 1-on-1 Agent Chat sessions (custom agents & local bridged CLI runtimes)
    for (const session of agentChatSessions) {
      if (currentUser && session.userId && session.userId !== currentUser.id) {
        continue;
      }
      const isRuntimeTarget = session.targetKey.startsWith("runtime:");
      const targetKind: AgentChatTargetKind = isRuntimeTarget ? "runtime" : "custom";
      const targetId = isRuntimeTarget
        ? session.targetKey.slice("runtime:".length)
        : session.targetKey.startsWith("custom:")
          ? session.targetKey.slice("custom:".length)
          : session.targetKey;

      let agentName = targetId;
      let sourceDetail = isRuntimeTarget ? "本地智能体" : "自定义智能体";
      let brandHint: string | null = null;
      let avatarText: string | undefined;
      let avatarTone: CustomAgentItem["avatarTone"] | undefined;

      if (isRuntimeTarget) {
        let foundRuntimeName: string | undefined;
        let foundMachineName: string | undefined;
        for (const machine of runtimeMachines) {
          const rt = machine.runtimes.find((r) => r.id === targetId);
          if (rt) {
            foundRuntimeName = rt.displayName;
            foundMachineName = machine.name;
            brandHint = resolveRuntimeBrandHint(rt.provider, piInfo);
            break;
          }
        }
        agentName = foundRuntimeName ?? "本地智能体";
        sourceDetail = foundMachineName ? `${agentName} · ${foundMachineName}` : agentName;
      } else {
        const customAgent = customAgents.find((a) => a.id === targetId);
        agentName = customAgent?.name ?? "自定义智能体";
        sourceDetail = customAgent?.role?.trim()
          ? `${agentName} · ${customAgent.role.trim()}`
          : agentName;
        avatarText = customAgent?.avatarText ?? agentName.slice(0, 1);
        avatarTone = customAgent?.avatarTone;
      }

      const lastMsg = session.messages[session.messages.length - 1];
      const updatedAt = lastMsg?.createdAt ?? session.updatedAt;
      const isStreaming =
        streamingAgentSessionIds.has(session.id) ||
        streamingAgentSessionIds.has(`pending:${session.targetKey}`);

      list.push({
        kind: "agent_chat",
        id: `ac:${session.id}`,
        targetKind,
        targetId,
        targetKey: session.targetKey,
        sessionId: session.id,
        tabId: `agent:${targetKind}:${targetId}`,
        title: session.title,
        sourceDetail,
        tooltip: `智能体 · ${sourceDetail} · ${session.title}`,
        updatedAt,
        brandHint,
        avatarText,
        avatarTone,
        isStreaming,
        isFailed: false,
      });
    }

    return list
      .sort((a, b) => {
        if (a.isStreaming !== b.isStreaming) return a.isStreaming ? -1 : 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      })
      .slice(0, 50);
  }, [
    currentUser,
    taskSessions,
    tasksById,
    rooms,
    threadsByRoom,
    agentChatSessions,
    customAgents,
    runtimeMachines,
    piInfo,
    streamingTaskSessionIds,
    streamingRoomThreadIds,
    streamingAgentSessionIds,
  ]);

  const sidebarAgents = useMemo<SidebarAgentEntry[]>(() => {
    const items: SidebarAgentEntry[] = [];

    // 1. User-created custom agents usable by the signed-in user in this workspace
    for (const agent of customAgents) {
      if (
        agent.shareStatus !== "approved" &&
        agent.createdByUserId &&
        currentUser?.id &&
        agent.createdByUserId !== currentUser.id
      ) {
        continue;
      }
      const targetKey = `custom:${agent.id}`;
      items.push({
        id: targetKey,
        targetKind: "custom",
        targetId: agent.id,
        targetKey,
        tabId: `agent:custom:${agent.id}`,
        name: agent.name,
        subtitle: agent.role,
        brandHint: null,
        avatarText: agent.avatarText,
        avatarTone: agent.avatarTone,
        shareStatus: agent.shareStatus,
        isStreaming: streamingAgentChatKeys.has(targetKey),
      });
    }

    // 2. Connected online local CLI agents (Codex / Claude Code / Pi); Cloud Harness lives in Settings -> 运行时
    for (const machine of runtimeMachines) {
      if (machine.kind !== "local" || machine.status !== "online") continue;
      for (const runtime of machine.runtimes) {
        if (runtime.status !== "online") continue;
        const targetKey = `runtime:${runtime.id}`;
        items.push({
          id: targetKey,
          targetKind: "runtime",
          targetId: runtime.id,
          targetKey,
          tabId: `agent:runtime:${runtime.id}`,
          name: runtime.displayName,
          subtitle: machine.name,
          brandHint: resolveRuntimeBrandHint(runtime.provider, piInfo),
          isOnlineDot: true,
          isStreaming: streamingAgentChatKeys.has(targetKey),
        });
      }
    }

    return items;
  }, [customAgents, currentUser, runtimeMachines, piInfo, streamingAgentChatKeys]);

  const handleWorkspaceSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!wsName.trim() || wsSubmitting) return;
    setWsSubmitting(true);
    try {
      await onCreateWorkspace({
        name: wsName.trim(),
        keyPrefix: wsPrefix.trim() || undefined,
      });
      setWsName("");
      setWsPrefix("");
      setWsDialogOpen(false);
    } finally {
      setWsSubmitting(false);
    }
  };

  const handleRoomDialogOpenChange = (open: boolean): void => {
    setRoomDialogOpen(open);
    if (!open) {
      setSelectedRoomMemberIds([]);
    }
  };

  const handleRoomSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!roomName.trim() || roomSubmitting) return;
    setRoomSubmitting(true);
    try {
      await onCreateRoom({
        name: roomName.trim(),
        description: roomDesc.trim() || undefined,
        memberUserIds: selectedRoomMemberIds.length > 0 ? selectedRoomMemberIds : undefined,
      });
      setRoomName("");
      setRoomDesc("");
      setSelectedRoomMemberIds([]);
      setRoomDialogOpen(false);
    } finally {
      setRoomSubmitting(false);
    }
  };

  const isSecretaryActive = activeTabId === "kova";
  const isSettingsActive = activeTabId === "settings";
  const isBoardActive = activeTabId === "board" || activeTabId.startsWith("task:");
  const isFilesActive = activeTabId === "files";
  const hasConfiguredModel = Boolean(piInfo?.configured);

  const navItemClass = (active: boolean): string =>
    cn(
      "group/nav flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors",
      active
        ? "bg-background font-medium text-foreground shadow-2xs ring-1 ring-border/70 dark:bg-accent dark:ring-border/60"
        : "text-foreground hover:bg-accent/65"
    );

  const visibleRecentEntries = recentExpandedAll
    ? recentEntries
    : recentEntries.slice(0, RECENT_VISIBLE_LIMIT);
  const hiddenRecentCount = Math.max(0, recentEntries.length - RECENT_VISIBLE_LIMIT);

  return (
    <aside
      aria-label="功能与群聊导航"
      className="flex h-full w-[244px] shrink-0 flex-col border-r bg-sidebar text-foreground select-none"
    >
      {/* Workspace Header */}
      <div className="flex h-11 shrink-0 items-center border-b px-2.5">
        {(() => {
          let otherWsUnread = 0;
          let otherWsMention = false;
          for (const ws of workspaces) {
            if (ws.id === activeWorkspace.id) continue;
            const info = unreadByWorkspace[ws.id];
            if (!info || info.count <= 0) continue;
            otherWsUnread += info.count;
            if (info.hasMention) otherWsMention = true;
          }
          return (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 px-2 text-sm font-semibold text-foreground"
                  />
                }
              >
                <span className="relative flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-semibold text-background">
                  {activeWorkspace.name.slice(0, 1).toUpperCase()}
                  {otherWsUnread > 0 && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute -top-1 -right-1 size-2 rounded-full ring-2 ring-sidebar",
                        otherWsMention ? "bg-amber-500" : "bg-rose-500"
                      )}
                    />
                  )}
                </span>
                <span className="truncate">{activeWorkspace.name}</span>
                {otherWsUnread > 0 && (
                  <span
                    title={`其他工作区有 ${otherWsUnread} 条未读群消息`}
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold text-white tabular-nums",
                      otherWsMention ? "bg-amber-500" : "bg-rose-500"
                    )}
                  >
                    {otherWsUnread > 99 ? "99+" : otherWsUnread}
                  </span>
                )}
                <ChevronDownIcon
                  aria-hidden="true"
                  className="ms-auto size-3.5 shrink-0 text-muted-foreground"
                />
              </MenuTrigger>
              <MenuPopup align="start" className="w-60">
                <MenuGroup>
                  <MenuGroupLabel>切换工作区</MenuGroupLabel>
                  {workspaces.map((ws) => {
                    const wsUnread = unreadByWorkspace[ws.id];
                    return (
                      <MenuItem key={ws.id} closeOnClick onClick={() => onSelectWorkspace(ws.id)}>
                        <LayersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        <span className="flex-1 truncate">{ws.name}</span>
                        {wsUnread && wsUnread.count > 0 && (
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold text-white tabular-nums",
                              wsUnread.hasMention ? "bg-amber-500" : "bg-rose-500"
                            )}
                          >
                            {wsUnread.hasMention ? "@ " : ""}
                            {wsUnread.count > 99 ? "99+" : wsUnread.count}
                          </span>
                        )}
                        {ws.id === activeWorkspace.id && (
                          <CheckIcon aria-hidden="true" className="size-3.5" />
                        )}
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
                <MenuSeparator />
                <MenuItem closeOnClick onClick={() => setWsDialogOpen(true)}>
                  <FolderPlusIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  新建工作区
                </MenuItem>
              </MenuPopup>
            </Menu>
          );
        })()}
      </div>

      {/* Main Scrollable Navigation */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 p-2.5">
          {/* L1: 核心主入口（kova + 任务看板 + 工作区文件） */}
          <nav aria-label="主导航" className="space-y-0.5">
            <button
              type="button"
              onClick={onOpenSecretaryTab}
              className={navItemClass(isSecretaryActive)}
            >
              <KovaAvatar className="size-5 rounded-md" />
              <span className="min-w-0 flex-1 truncate font-medium">kova</span>
              {secretaryStreaming && (
                <span
                  className="size-2 shrink-0 animate-pulse rounded-full bg-violet-500"
                  title="kova 正在回复"
                />
              )}
            </button>

            <button type="button" onClick={onOpenBoardTab} className={navItemClass(isBoardActive)}>
              <span className="flex size-5 shrink-0 items-center justify-center">
                <ClipboardCheckIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4",
                    isBoardActive ? "text-foreground" : "text-muted-foreground"
                  )}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">任务看板</span>
              {taskCount > 0 && (
                <span className="shrink-0 rounded-md bg-muted/80 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                  {taskCount}
                </span>
              )}
            </button>

            <button type="button" onClick={onOpenFilesTab} className={navItemClass(isFilesActive)}>
              <span className="flex size-5 shrink-0 items-center justify-center">
                <FolderOpenIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4",
                    isFilesActive ? "text-foreground" : "text-muted-foreground"
                  )}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">工作区文件</span>
              {fileCount > 0 && (
                <span className="shrink-0 rounded-md bg-muted/80 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                  {fileCount}
                </span>
              )}
            </button>
          </nav>

          <div className="border-t border-border/60" />

          {/* L2: 群聊（可折叠） */}
          {(() => {
            let totalRoomUnread = 0;
            let hasAnyRoomMention = false;
            for (const room of rooms) {
              const info = unreadByRoom[room.id];
              if (!info || info.count <= 0) continue;
              totalRoomUnread += info.count;
              if (info.hasMention) hasAnyRoomMention = true;
            }
            return (
              <div>
                <div className="mb-1 flex items-center justify-between gap-1 px-1">
                  <button
                    type="button"
                    aria-expanded={roomsOpen}
                    onClick={() => setRoomsOpen((prev) => !prev)}
                    className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ChevronRightIcon
                      aria-hidden="true"
                      className={cn(
                        "size-3 shrink-0 transition-transform duration-150",
                        roomsOpen && "rotate-90"
                      )}
                    />
                    <span className="truncate">群聊</span>
                    <span className="text-[10.5px] text-muted-foreground/80 tabular-nums">
                      · {rooms.length}
                    </span>
                    {totalRoomUnread > 0 && (
                      <span className="ms-1 inline-flex shrink-0 items-center gap-1">
                        {hasAnyRoomMention && (
                          <span className="rounded bg-amber-500/20 px-1 py-px text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                            @
                          </span>
                        )}
                        <span className="min-w-[17px] rounded-full bg-rose-500 px-1.5 py-px text-center text-[10px] font-semibold text-white tabular-nums">
                          {totalRoomUnread > 99 ? "99+" : totalRoomUnread}
                        </span>
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="新建群聊"
                    title="新建群聊"
                    onClick={() => setRoomDialogOpen(true)}
                    className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <PlusIcon aria-hidden="true" className="size-3.5" />
                  </button>
                </div>

                {roomsOpen &&
                  (rooms.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setRoomDialogOpen(true)}
                      className="flex w-full items-center gap-2 rounded-lg border border-dashed px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
                    >
                      <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="truncate">新建群聊</span>
                    </button>
                  ) : (
                    <nav aria-label="群聊列表" className="space-y-0.5">
                      {rooms.map((room) => {
                        const isActive = activeTabId === `room:${room.id}`;
                        const unread = unreadByRoom[room.id] ?? { count: 0, hasMention: false };
                        const hasUnread = unread.count > 0;
                        const isStreaming = streamingRoomIds.has(room.id);

                        return (
                          <button
                            key={room.id}
                            type="button"
                            onClick={() => onOpenRoomTab(room.id)}
                            className={cn(
                              navItemClass(isActive),
                              "relative",
                              hasUnread &&
                                (unread.hasMention
                                  ? "bg-amber-500/12 ring-1 ring-amber-500/30 hover:bg-amber-500/18"
                                  : "bg-rose-500/[0.09] ring-1 ring-rose-500/25 hover:bg-rose-500/[0.14]")
                            )}
                          >
                            {hasUnread && (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "absolute top-1.5 bottom-1.5 left-0.5 w-[3px] rounded-full",
                                  unread.hasMention ? "bg-amber-500" : "bg-rose-500"
                                )}
                              />
                            )}
                            <span className="relative flex size-5 shrink-0 items-center justify-center">
                              <HashIcon
                                aria-hidden="true"
                                className={cn(
                                  "size-3.5 transition-colors",
                                  hasUnread
                                    ? unread.hasMention
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-rose-500"
                                    : isActive
                                      ? "text-foreground"
                                      : "text-foreground/65 group-hover/nav:text-foreground"
                                )}
                              />
                              {hasUnread && (
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "absolute top-0.5 right-0.5 size-1.5 rounded-full",
                                    unread.hasMention ? "bg-amber-500" : "bg-rose-500"
                                  )}
                                />
                              )}
                            </span>
                            <span
                              className={cn(
                                "min-w-0 flex-1 truncate",
                                hasUnread && "font-semibold text-foreground"
                              )}
                            >
                              {room.name}
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {isStreaming && (
                                <span
                                  className="size-2 shrink-0 animate-pulse rounded-full bg-violet-500"
                                  title="AI 正在回复"
                                />
                              )}
                              {hasUnread && (
                                <>
                                  {unread.hasMention && (
                                    <span
                                      className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                                      title="有人 @ 了你"
                                    >
                                      @
                                    </span>
                                  )}
                                  <span className="min-w-[18px] rounded-full bg-rose-500 px-1.5 py-0.5 text-center text-[10px] font-semibold text-white tabular-nums shadow-xs">
                                    {unread.count > 99 ? "99+" : unread.count}
                                  </span>
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </nav>
                  ))}
              </div>
            );
          })()}

          {/* L3: 智能体（自定义智能体 + 已连接的本地 CLI，可折叠） */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-1 px-1">
              <button
                type="button"
                aria-expanded={agentsOpen}
                onClick={() => setAgentsOpen((prev) => !prev)}
                className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronRightIcon
                  aria-hidden="true"
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-150",
                    agentsOpen && "rotate-90"
                  )}
                />
                <span className="truncate">智能体</span>
                {sidebarAgents.length > 0 && (
                  <span className="text-[10.5px] text-muted-foreground/80 tabular-nums">
                    · {sidebarAgents.length}
                  </span>
                )}
              </button>
              <Menu>
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label="新建或连接智能体"
                      title="新建或连接智能体"
                      className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    />
                  }
                >
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                </MenuTrigger>
                <MenuPopup align="end" className="w-44">
                  <MenuItem closeOnClick onClick={() => setAgentDialogOpen(true)}>
                    <BotIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    新建智能体
                  </MenuItem>
                  <MenuItem closeOnClick onClick={() => onOpenSettingsTab("runtimes")}>
                    <LaptopIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    连接本地 CLI…
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>

            {agentsOpen &&
              (sidebarAgents.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setAgentDialogOpen(true)}
                  className="flex w-full items-center gap-2 rounded-lg border border-dashed px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
                >
                  <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">新建智能体</span>
                </button>
              ) : (
                <nav aria-label="智能体列表" className="space-y-0.5">
                  {sidebarAgents.map((agent) => {
                    const isActive = activeTabId === agent.tabId;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => onOpenAgentTab(agent.targetKind, agent.targetId)}
                        title={agent.subtitle ? `${agent.name} · ${agent.subtitle}` : agent.name}
                        className={navItemClass(isActive)}
                      >
                        {agent.targetKind === "runtime" ? (
                          <span className="relative flex size-[22px] shrink-0 items-center justify-center rounded-md border border-border/75 bg-background text-foreground shadow-2xs">
                            <ProductBrandIcon hint={agent.brandHint} className="size-3.5" />
                            {agent.isOnlineDot && (
                              <span
                                className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-emerald-500 ring-2 ring-sidebar"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        ) : (
                          <span
                            className={cn(
                              "flex size-[22px] shrink-0 items-center justify-center rounded-md text-[10px] font-semibold",
                              getAgentToneDotClass(agent.avatarTone)
                            )}
                          >
                            {(agent.avatarText ?? agent.name).slice(0, 1)}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                        {agent.isStreaming ? (
                          <span
                            className="size-2 shrink-0 animate-pulse rounded-full bg-violet-500"
                            title="正在回复"
                          />
                        ) : agent.targetKind === "runtime" && agent.subtitle ? (
                          <span className="max-w-[64px] shrink-0 truncate text-[10.5px] text-muted-foreground">
                            {agent.subtitle}
                          </span>
                        ) : agent.targetKind === "custom" &&
                          agent.shareStatus &&
                          agent.shareStatus !== "approved" ? (
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[9.5px] text-muted-foreground">
                            {agent.shareStatus === "pending"
                              ? "待审"
                              : agent.shareStatus === "rejected"
                                ? "驳回"
                                : "私有"}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </nav>
              ))}
          </div>

          {/* L4: 最近会话（默认展开最多 10 条，超出折叠） */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-1 px-1">
              <button
                type="button"
                aria-expanded={recentOpen}
                onClick={() => setRecentOpen((prev) => !prev)}
                className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronRightIcon
                  aria-hidden="true"
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-150",
                    recentOpen && "rotate-90"
                  )}
                />
                <span className="truncate">最近会话</span>
                {recentEntries.length > 0 && (
                  <span className="text-[10.5px] text-muted-foreground/80 tabular-nums">
                    · {recentEntries.length}
                  </span>
                )}
              </button>
            </div>

            {recentOpen &&
              (recentEntries.length === 0 ? (
                <div className="px-2.5 py-1 text-xs text-muted-foreground">暂无最近会话</div>
              ) : (
                <nav aria-label="最近会话列表" className="space-y-0.5">
                  {visibleRecentEntries.map((entry) => {
                    const activeAgentSessionId =
                      entry.kind === "agent_chat"
                        ? (activeAgentSessionByTarget[entry.targetKey] ??
                          agentChatSessions.find((s) => s.targetKey === entry.targetKey)?.id)
                        : undefined;
                    const isActive =
                      entry.kind === "task"
                        ? activeTabId === entry.tabId
                        : entry.kind === "agent_chat"
                          ? activeTabId === entry.tabId && activeAgentSessionId === entry.sessionId
                          : activeTabId === `room-thread:${entry.threadId}` ||
                            (activeTabId === `room:${entry.roomId}` &&
                              activeRoomThreadId === entry.threadId);
                    return (
                      <div
                        key={entry.id}
                        className={cn(
                          "group/recent relative flex items-start rounded-lg transition-colors",
                          isActive
                            ? "bg-background text-foreground shadow-2xs ring-1 ring-border/70 dark:bg-accent dark:ring-border/60"
                            : "text-foreground/80 hover:bg-accent/65 hover:text-foreground"
                        )}
                      >
                        <button
                          type="button"
                          title={entry.tooltip}
                          onClick={() => {
                            if (entry.kind === "task") {
                              onOpenTaskSessionTab(entry.task, entry.sessionId);
                            } else if (entry.kind === "agent_chat") {
                              onOpenAgentTab(entry.targetKind, entry.targetId, entry.sessionId);
                            } else {
                              onOpenRoomThread(entry.roomId, entry.threadId);
                            }
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2.5 px-2 py-1.5 text-left"
                        >
                          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                            {entry.kind === "task" ? (
                              <ClipboardCheckIcon
                                aria-hidden="true"
                                className="size-3.5 text-emerald-600 dark:text-emerald-400"
                              />
                            ) : entry.kind === "agent_chat" ? (
                              entry.targetKind === "runtime" ? (
                                <ProductBrandIcon hint={entry.brandHint} className="size-3.5" />
                              ) : (
                                <span
                                  className={cn(
                                    "flex size-4 items-center justify-center rounded text-[9px] font-semibold",
                                    getAgentToneDotClass(entry.avatarTone)
                                  )}
                                >
                                  {(entry.avatarText ?? "A").slice(0, 1)}
                                </span>
                              )
                            ) : entry.threadKind === "team" ? (
                              <UsersIcon
                                aria-hidden="true"
                                className="size-3.5 text-violet-600 dark:text-violet-400"
                              />
                            ) : (
                              <HashIcon
                                aria-hidden="true"
                                className="size-3.5 text-violet-600 dark:text-violet-400"
                              />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate text-xs",
                                  isActive
                                    ? "font-medium text-foreground"
                                    : "font-medium text-foreground/85"
                                )}
                              >
                                {entry.title}
                              </span>
                              {entry.isStreaming ? (
                                <span
                                  className={cn(
                                    "size-1.5 shrink-0 animate-pulse rounded-full transition-opacity group-hover/recent:opacity-0",
                                    entry.kind === "task"
                                      ? "bg-emerald-500"
                                      : entry.kind === "agent_chat"
                                        ? "bg-sky-500"
                                        : "bg-violet-500"
                                  )}
                                  title="运行中"
                                />
                              ) : entry.isFailed ? (
                                <span
                                  className="size-1.5 shrink-0 rounded-full bg-destructive transition-opacity group-hover/recent:opacity-0"
                                  title="执行失败或需处理"
                                />
                              ) : (
                                <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums transition-opacity group-hover/recent:opacity-0">
                                  {formatRelativeUpdate(entry.updatedAt)
                                    .replace(/^更新于\s*/, "")
                                    .replace("前", "")}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1 text-[10.5px] text-muted-foreground">
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1 py-px text-[9.5px] font-medium",
                                  entry.kind === "task"
                                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                    : entry.kind === "agent_chat"
                                      ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                                      : "bg-violet-500/12 text-violet-700 dark:text-violet-300"
                                )}
                              >
                                {entry.kind === "task"
                                  ? "任务"
                                  : entry.kind === "agent_chat"
                                    ? "智能体"
                                    : "群聊"}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{entry.sourceDetail}</span>
                            </span>
                          </span>
                        </button>

                        <button
                          type="button"
                          aria-label={`删除会话 ${entry.title}`}
                          title="删除最近会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDeleteEntry(entry);
                          }}
                          className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-focus-within/recent:opacity-100 group-hover/recent:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100"
                        >
                          <Trash2Icon aria-hidden="true" className="size-3" />
                        </button>
                      </div>
                    );
                  })}

                  {hiddenRecentCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setRecentExpandedAll((prev) => !prev)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground"
                    >
                      <span className="flex size-5 shrink-0 items-center justify-center">
                        <ChevronDownIcon
                          aria-hidden="true"
                          className={cn(
                            "size-3 transition-transform duration-150",
                            recentExpandedAll && "rotate-180"
                          )}
                        />
                      </span>
                      <span>
                        {recentExpandedAll ? "收起多余会话" : `展开其余 ${hiddenRecentCount} 条`}
                      </span>
                    </button>
                  )}
                </nav>
              ))}
          </div>
        </div>
      </ScrollArea>

      {/* Bottom-Left Sticky Footer: User Account Menu */}
      <div className="shrink-0 border-t p-2.5">
        {currentUser ? (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                    isSettingsActive
                      ? "bg-background text-foreground shadow-2xs ring-1 ring-border/70 dark:bg-accent dark:ring-border/60"
                      : "hover:bg-accent/65"
                  )}
                />
              }
            >
              <span className="relative shrink-0">
                <UserAvatar
                  name={currentUser.name}
                  avatar={currentUser.avatar}
                  avatarText={currentUser.avatarText}
                  avatarTone={currentUser.avatarTone}
                  decorative
                  className="size-7"
                  fallbackClassName="text-[11px]"
                />
                {!hasConfiguredModel && (
                  <span
                    className="absolute -top-0.5 -right-0.5 z-20 size-2 rounded-full bg-amber-500 ring-2 ring-sidebar"
                    title="尚未配置模型服务商"
                    aria-hidden="true"
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">
                  {currentUser.name}
                </span>
                <span className="block truncate text-[10.5px] text-muted-foreground">
                  {currentUser.email || `@${currentUser.handle}`}
                </span>
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </MenuTrigger>
            <MenuPopup align="start" side="top" className="w-56">
              <MenuGroup>
                <MenuGroupLabel>当前账号 (@{currentUser.handle})</MenuGroupLabel>
                <MenuItem closeOnClick onClick={() => onOpenSettingsTab()}>
                  <SettingsIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span className="flex-1">设置</span>
                  {!hasConfiguredModel && (
                    <span
                      className="size-2 shrink-0 rounded-full bg-amber-500"
                      title="尚未配置模型服务商"
                      aria-hidden="true"
                    />
                  )}
                </MenuItem>
              </MenuGroup>
              <MenuSeparator />
              <MenuItem
                closeOnClick
                variant="destructive"
                onClick={() => {
                  void onLogout();
                }}
              >
                <LogOutIcon aria-hidden="true" className="size-3.5" />
                退出登录
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : (
          <button
            type="button"
            onClick={() => onOpenSettingsTab()}
            className={navItemClass(isSettingsActive)}
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              <SettingsIcon
                aria-hidden="true"
                className={cn(
                  "size-4",
                  isSettingsActive ? "text-foreground" : "text-muted-foreground"
                )}
              />
            </span>
            <span className="min-w-0 flex-1 truncate">设置</span>
          </button>
        )}
      </div>

      {/* Create Workspace Dialog */}
      <Dialog open={wsDialogOpen} onOpenChange={setWsDialogOpen}>
        <DialogPopup className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>新建工作区</DialogTitle>
            <DialogDescription>
              每个工作区拥有独立的群聊列表与任务编号前缀，数据保存在本地 PostgreSQL。
            </DialogDescription>
          </DialogHeader>
          <Form className="contents" onSubmit={handleWorkspaceSubmit}>
            <DialogPanel className="space-y-4">
              <Field>
                <FieldLabel>工作区名称</FieldLabel>
                <Input
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="例如：产品研发中心"
                  required
                  autoFocus
                />
              </Field>
              <Field>
                <FieldLabel>任务编号前缀（可选）</FieldLabel>
                <Input
                  value={wsPrefix}
                  onChange={(e) => setWsPrefix(e.target.value.toUpperCase())}
                  placeholder="例如：BEY / MIZ"
                  maxLength={6}
                />
              </Field>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
              <Button type="submit" disabled={!wsName.trim() || wsSubmitting}>
                {wsSubmitting ? "创建中..." : "创建工作区"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogPopup>
      </Dialog>

      {/* Create Room Dialog */}
      <Dialog open={roomDialogOpen} onOpenChange={handleRoomDialogOpenChange}>
        <DialogPopup className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>新建群聊</DialogTitle>
            <DialogDescription>
              仅你与受邀成员可见此群聊，创建后可在群聊信息中继续邀请或移出成员。
            </DialogDescription>
          </DialogHeader>
          <Form className="contents" onSubmit={handleRoomSubmit}>
            <DialogPanel className="space-y-4">
              <Field>
                <FieldLabel>群聊名称</FieldLabel>
                <Input
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="例如：前端迭代群"
                  required
                  autoFocus
                />
              </Field>
              <Field>
                <FieldLabel>群简介（可选）</FieldLabel>
                <Input
                  value={roomDesc}
                  onChange={(e) => setRoomDesc(e.target.value)}
                  placeholder="说明该群聊的协作主题"
                />
              </Field>
              {invitableWorkspaceMembers.length > 0 && (
                <Field>
                  <FieldLabel>
                    邀请工作区成员（可选
                    {selectedRoomMemberIds.length > 0
                      ? ` · 已选 ${selectedRoomMemberIds.length} 人`
                      : ""}
                    ）
                  </FieldLabel>
                  <CheckboxGroup
                    aria-label="邀请工作区成员"
                    value={selectedRoomMemberIds}
                    onValueChange={setSelectedRoomMemberIds}
                    className="max-h-40 w-full gap-1.5 overflow-y-auto rounded-lg border bg-muted/20 p-2"
                  >
                    {invitableWorkspaceMembers.map((member) => (
                      <Label
                        key={member.userId}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs font-normal transition-colors hover:bg-accent/60"
                      >
                        <Checkbox value={member.userId} />
                        <UserAvatar
                          name={member.name}
                          avatar={member.avatar}
                          avatarText={member.avatarText}
                          avatarTone={member.avatarTone}
                          decorative
                          className="size-5 shrink-0"
                          fallbackClassName="text-[10px]"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                          {member.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                          @{member.handle}
                        </span>
                      </Label>
                    ))}
                  </CheckboxGroup>
                </Field>
              )}
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
              <Button type="submit" disabled={!roomName.trim() || roomSubmitting}>
                {roomSubmitting ? "创建中..." : "创建群聊"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogPopup>
      </Dialog>
      {/* Create Agent Dialog */}
      <CreateAgentDialog
        open={agentDialogOpen}
        onOpenChange={setAgentDialogOpen}
        onCreateAgent={onCreateCustomAgent}
      />

      {/* Recent Session Soft-Delete Confirmation */}
      <AlertDialog
        open={Boolean(pendingDeleteEntry)}
        onOpenChange={(open) => {
          if (!open && !deletingRecent) setPendingDeleteEntry(null);
        }}
      >
        <AlertDialogPopup>
          {pendingDeleteEntry && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>确认删除会话「{pendingDeleteEntry.title}」</AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingDeleteEntry.kind === "room_thread"
                    ? "删除后将从「最近会话」及对应群聊的二级会话导轨与侧栏中移除（已分享到群聊的公开总结消息会保留）；该操作采用软删除。"
                    : pendingDeleteEntry.kind === "task"
                      ? "删除后将从「最近会话」及任务详情「我的会话」列表中移除（已沉淀到任务中的产出资产会保留）；该操作采用软删除。"
                      : "删除后将从「最近会话」及该智能体的历史会话列表中移除；该操作采用软删除。"}
                  {pendingDeleteEntry.isStreaming
                    ? " 当前会话正在运行中，删除将同时中止这次执行。"
                    : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  render={<Button type="button" variant="ghost" disabled={deletingRecent} />}
                >
                  取消
                </AlertDialogClose>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deletingRecent}
                  onClick={async () => {
                    if (!pendingDeleteEntry || deletingRecent) return;
                    setDeletingRecent(true);
                    try {
                      if (pendingDeleteEntry.kind === "task") {
                        await onDeleteTaskSession(pendingDeleteEntry.sessionId);
                      } else if (pendingDeleteEntry.kind === "room_thread") {
                        await onDeleteRoomThread(
                          pendingDeleteEntry.roomId,
                          pendingDeleteEntry.threadId
                        );
                      } else {
                        await onDeleteAgentChatSession(
                          pendingDeleteEntry.targetKey,
                          pendingDeleteEntry.sessionId
                        );
                      }
                      setPendingDeleteEntry(null);
                    } finally {
                      setDeletingRecent(false);
                    }
                  }}
                >
                  {deletingRecent ? "删除中..." : "确认删除"}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogPopup>
      </AlertDialog>
    </aside>
  );
}
