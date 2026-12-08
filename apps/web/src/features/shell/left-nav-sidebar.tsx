"use client";

import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  HashIcon,
  LaptopIcon,
  LayersIcon,
  LogOutIcon,
  PlayIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  SparklesIcon,
  UsersIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useMemo, useState } from "react";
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
import type { AuthUser, WorkspaceMemberItem } from "@kova/protocol";
import type {
  AgentChatTargetKind,
  CustomAgentItem,
  PiRuntimeInfo,
  Room,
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

interface RecentSessionEntry {
  id: string;
  tabId: string;
  title: string;
  updatedAt: string;
  isStreaming: boolean;
  task: TaskItem;
  sessionId: string;
}

function resolveRuntimeBrandHint(
  provider: RuntimeProvider,
  piInfo: PiRuntimeInfo | null
): string | null {
  switch (provider) {
    case "codex":
      return "codex";
    case "claude":
      return "claude-code";
    case "pi":
      return "pi";
    case "cloud-harness":
      return piInfo?.provider ?? piInfo?.model ?? "pi";
  }
}

interface LeftNavSidebarProps {
  currentUser: AuthUser | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  workspaceMembers: WorkspaceMemberItem[];
  rooms: Room[];
  customAgents: CustomAgentItem[];
  taskSessions: TaskSession[];
  tasksById: Record<string, TaskItem>;
  runtimeMachines: RuntimeMachineItem[];
  activeTabId: string;
  taskCount: number;
  fileCount: number;
  unreadByRoom: Record<string, { count: number; hasMention: boolean }>;
  streamingRoomIds: ReadonlySet<string>;
  streamingTaskSessionIds: ReadonlySet<string>;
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
  onOpenAgentTab: (targetKind: AgentChatTargetKind, targetId: string) => void;
  onOpenTaskSessionTab: (task: TaskItem, sessionId: string) => void;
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
  customAgents,
  taskSessions,
  tasksById,
  runtimeMachines,
  activeTabId,
  taskCount,
  fileCount,
  unreadByRoom,
  streamingRoomIds,
  streamingTaskSessionIds,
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
  onOpenAgentTab,
  onOpenTaskSessionTab,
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

  const recentEntries = useMemo<RecentSessionEntry[]>(() => {
    const list: RecentSessionEntry[] = [];

    for (const session of taskSessions) {
      const task = tasksById[session.taskId];
      if (!task) continue;
      const last = session.messages[session.messages.length - 1];
      const isStreaming = streamingTaskSessionIds.has(session.id);
      list.push({
        id: `ts:${session.id}`,
        tabId: `task-session:${session.id}`,
        title: `${task.code} · ${session.title}`,
        updatedAt: isStreaming ? new Date().toISOString() : (last?.createdAt ?? session.updatedAt),
        isStreaming,
        task,
        sessionId: session.id,
      });
    }

    return list
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 12);
  }, [taskSessions, tasksById, streamingTaskSessionIds]);

  const sidebarAgents = useMemo<SidebarAgentEntry[]>(() => {
    const items: SidebarAgentEntry[] = [];

    // 1. User-created custom agents in this workspace
    for (const agent of customAgents) {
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
  }, [customAgents, runtimeMachines, piInfo, streamingAgentChatKeys]);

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

  return (
    <aside
      aria-label="功能与群聊导航"
      className="flex h-full w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground select-none"
    >
      {/* Workspace Header */}
      <div className="flex h-11 shrink-0 items-center border-b px-2.5">
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                className="h-8 w-full justify-start gap-2 px-2 text-sm font-semibold"
              />
            }
          >
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-semibold text-background">
              {activeWorkspace.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="truncate">{activeWorkspace.name}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className="ms-auto size-3.5 shrink-0 text-muted-foreground"
            />
          </MenuTrigger>
          <MenuPopup align="start" className="w-56">
            <MenuGroup>
              <MenuGroupLabel>切换工作区</MenuGroupLabel>
              {workspaces.map((ws) => (
                <MenuItem key={ws.id} closeOnClick onClick={() => onSelectWorkspace(ws.id)}>
                  <LayersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span className="flex-1 truncate">{ws.name}</span>
                  {ws.id === activeWorkspace.id && (
                    <CheckIcon aria-hidden="true" className="size-3.5" />
                  )}
                </MenuItem>
              ))}
            </MenuGroup>
            <MenuSeparator />
            <MenuItem closeOnClick onClick={() => setWsDialogOpen(true)}>
              <FolderPlusIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              新建工作区
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      {/* Main Scrollable Navigation: kova + 功能 + 群聊 + 智能体 */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-2.5">
          {/* 顶部独立 kova 入口（小写，无多余文案） */}
          <nav aria-label="kova">
            <button
              type="button"
              onClick={onOpenSecretaryTab}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                isSecretaryActive
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-sidebar-foreground/90 hover:bg-accent/60 hover:text-sidebar-foreground"
              )}
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
                <SparklesIcon aria-hidden="true" className="size-3" />
              </span>
              <span className="min-w-0 flex-1 truncate">kova</span>
              {secretaryStreaming && (
                <span
                  className="size-2 shrink-0 animate-pulse rounded-full bg-violet-500"
                  title="kova 正在回复"
                />
              )}
            </button>
          </nav>

          {/* 功能区：任务看板 + 工作区文件 */}
          <div>
            <div className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">功能</div>
            <nav aria-label="功能区" className="space-y-0.5">
              <button
                type="button"
                onClick={onOpenBoardTab}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                  isBoardActive
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-sidebar-foreground/85 hover:bg-accent/60 hover:text-sidebar-foreground"
                )}
              >
                <ClipboardCheckIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    isBoardActive ? "text-foreground" : "text-muted-foreground"
                  )}
                />
                <span className="min-w-0 flex-1 truncate">任务看板</span>
                {taskCount > 0 && (
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {taskCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenFilesTab}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                  isFilesActive
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-sidebar-foreground/85 hover:bg-accent/60 hover:text-sidebar-foreground"
                )}
              >
                <FolderOpenIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    isFilesActive ? "text-foreground" : "text-muted-foreground"
                  )}
                />
                <span className="min-w-0 flex-1 truncate">工作区文件</span>
                {fileCount > 0 && (
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {fileCount}
                  </span>
                )}
              </button>
            </nav>
          </div>

          {/* 群聊列表区 */}
          <div>
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                群聊 ({rooms.length})
              </span>
              <button
                type="button"
                aria-label="新建群聊"
                title="新建群聊"
                onClick={() => setRoomDialogOpen(true)}
                className="flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <PlusIcon aria-hidden="true" className="size-3.5" />
              </button>
            </div>

            {rooms.length === 0 ? (
              <button
                type="button"
                onClick={() => setRoomDialogOpen(true)}
                className="flex w-full items-center gap-2 rounded-lg border border-dashed px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
              >
                <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="truncate">新建群聊</span>
              </button>
            ) : (
              <nav aria-label="群聊列表" className="space-y-0.5">
                {rooms.map((room) => {
                  const isActive = activeTabId === `room:${room.id}`;
                  const unread = unreadByRoom[room.id] ?? { count: 0, hasMention: false };
                  const isStreaming = streamingRoomIds.has(room.id);

                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => onOpenRoomTab(room.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                        isActive
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-sidebar-foreground/85 hover:bg-accent/60 hover:text-sidebar-foreground"
                      )}
                    >
                      <HashIcon
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 shrink-0",
                          isActive ? "text-foreground" : "text-muted-foreground"
                        )}
                      />
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          !isActive && unread.count > 0 && "font-medium text-foreground"
                        )}
                      >
                        {room.name}
                      </span>
                      {isStreaming ? (
                        <span
                          className="size-2 shrink-0 animate-pulse rounded-full bg-violet-500"
                          title="AI 正在回复"
                        />
                      ) : !isActive && unread.count > 0 ? (
                        <span className="flex shrink-0 items-center gap-1">
                          {unread.hasMention && (
                            <span
                              className="rounded bg-amber-500/18 px-1 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                              title="有人 @ 了你"
                            >
                              @
                            </span>
                          )}
                          <span className="min-w-[18px] rounded-full bg-foreground px-1.5 py-0.5 text-center text-[10px] font-medium text-background tabular-nums">
                            {unread.count > 99 ? "99+" : unread.count}
                          </span>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>

          {/* 智能体（用户创建的自定义智能体 + 已连接的本地 CLI 智能体，点击进入一对一对话） */}
          <div>
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                智能体{sidebarAgents.length > 0 ? ` (${sidebarAgents.length})` : ""}
              </span>
              <Menu>
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label="新建或连接智能体"
                      title="新建或连接智能体"
                      className="flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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

            {sidebarAgents.length === 0 ? (
              <button
                type="button"
                onClick={() => setAgentDialogOpen(true)}
                className="flex w-full items-center gap-2 rounded-lg border border-dashed px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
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
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                        isActive
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-sidebar-foreground/85 hover:bg-accent/60 hover:text-sidebar-foreground"
                      )}
                    >
                      {agent.targetKind === "runtime" ? (
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          <ProductBrandIcon hint={agent.brandHint} className="size-3.5" />
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-semibold",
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
                      ) : agent.targetKind === "runtime" ? (
                        <>
                          {agent.subtitle && (
                            <span className="max-w-[60px] shrink-0 truncate text-[10.5px] text-muted-foreground/75">
                              {agent.subtitle}
                            </span>
                          )}
                          {agent.isOnlineDot && (
                            <span
                              className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                              aria-hidden="true"
                            />
                          )}
                        </>
                      ) : null}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>

          {/* 会话（近期任务执行会话列表） */}
          <div>
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                会话{recentEntries.length > 0 ? ` (${recentEntries.length})` : ""}
              </span>
            </div>

            {recentEntries.length === 0 ? (
              <div className="px-2 py-1 text-xs text-muted-foreground/70">暂无近期会话</div>
            ) : (
              <nav aria-label="会话列表" className="space-y-0.5">
                {recentEntries.map((entry) => {
                  const isActive = activeTabId === entry.tabId;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onOpenTaskSessionTab(entry.task, entry.sessionId)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                        isActive
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-sidebar-foreground/80 hover:bg-accent/60 hover:text-sidebar-foreground"
                      )}
                    >
                      <PlayIcon
                        aria-hidden="true"
                        className="size-2.5 shrink-0 fill-emerald-600 text-emerald-600 dark:fill-emerald-400 dark:text-emerald-400"
                      />
                      <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      {entry.isStreaming ? (
                        <span
                          className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500"
                          title="运行中"
                        />
                      ) : (
                        <span className="shrink-0 text-[10px] text-muted-foreground/70">
                          {formatRelativeUpdate(entry.updatedAt)
                            .replace(/^更新于\s*/, "")
                            .replace("前", "")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>
        </div>
      </ScrollArea>

      {/* Bottom-Left Sticky Footer: User Account Menu (with Settings inside) */}
      <div className="shrink-0 border-t p-2.5">
        {currentUser ? (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                    isSettingsActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/60"
                  )}
                />
              }
            >
              <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-foreground">
                {currentUser.avatarText}
                {!hasConfiguredModel && (
                  <span
                    className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-sidebar"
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
                  {currentUser.email}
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
                <MenuItem closeOnClick onClick={() => onOpenSettingsTab("runtimes")}>
                  <ServerIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  运行时与云端沙箱
                </MenuItem>
                <MenuItem closeOnClick onClick={() => onOpenSettingsTab("members")}>
                  <UsersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  成员与邀请管理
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
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
              isSettingsActive
                ? "bg-accent font-medium text-accent-foreground"
                : "text-sidebar-foreground/85 hover:bg-accent/60 hover:text-sidebar-foreground"
            )}
          >
            <SettingsIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                isSettingsActive ? "text-foreground" : "text-muted-foreground"
              )}
            />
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
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">
                          {member.avatarText}
                        </span>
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
    </aside>
  );
}
