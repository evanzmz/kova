"use client";

import { getLocalCliBrandHint } from "@kova/protocol";

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  ClipboardCheckIcon,
  FolderOpenIcon,
  HashIcon,
  MessageSquareTextIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlayIcon,
  PlusIcon,
  SettingsIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type DragEvent, type ReactElement, useState } from "react";
import { KovaAvatar } from "@/components/shared/kova-mascot";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { cn } from "@/lib/utils";
import type {
  AgentRuntimeItem,
  ChatMessageItem,
  CustomAgentItem,
  Room,
  RoomThreadItem,
  TaskItem,
  TaskSession,
  WorkbenchTab,
  Workspace,
} from "@/types/workbench";
import { TaskStatusIcon } from "@/features/tasks/task-status-icon";
import {
  NotificationPermissionButton,
  RealtimeStatusIndicator,
  UnreadMessagesMenu,
} from "./notification-controls";

const TAB_DRAG_MIME = "application/x-kova-tab";

interface BrowserTabBarProps {
  tabs: WorkbenchTab[];
  activeTabId: string;
  rooms: Room[];
  allRooms: Room[];
  workspaces: Workspace[];
  activeWorkspaceId: string;
  messagesByRoom: Record<string, ChatMessageItem[]>;
  roomsById: Record<string, Room>;
  unreadByRoom: Record<string, { count: number; hasMention: boolean }>;
  realtimeConnected: boolean;
  threadsByRoom: Record<string, RoomThreadItem[]>;
  customAgentsById: Record<string, CustomAgentItem>;
  runtimesById: Record<string, AgentRuntimeItem>;
  tasksById: Record<string, TaskItem>;
  taskSessionsById: Record<string, TaskSession>;
  canGoBack: boolean;
  canGoForward: boolean;
  sidebarOpen: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onReorderTabs: (sourceTabId: string, targetTabId: string, position: "before" | "after") => void;
  onOpenSecretaryTab: () => void;
  onOpenSettingsTab: () => void;
  onOpenNotificationSettings: () => void;
  onOpenBoardTab: () => void;
  onOpenFilesTab: () => void;
  onOpenRoomTab: (roomId: string) => void;
  onMarkAllRoomsRead: (roomIds: string[]) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onToggleSidebar: () => void;
}

export function BrowserTabBar({
  tabs,
  activeTabId,
  rooms,
  allRooms,
  workspaces,
  activeWorkspaceId,
  messagesByRoom,
  roomsById,
  unreadByRoom,
  realtimeConnected,
  threadsByRoom,
  customAgentsById,
  runtimesById,
  tasksById,
  taskSessionsById,
  canGoBack,
  canGoForward,
  sidebarOpen,
  onSelectTab,
  onCloseTab,
  onReorderTabs,
  onOpenSecretaryTab,
  onOpenSettingsTab,
  onOpenNotificationSettings,
  onOpenBoardTab,
  onOpenFilesTab,
  onOpenRoomTab,
  onMarkAllRoomsRead,
  onGoBack,
  onGoForward,
  onToggleSidebar,
}: BrowserTabBarProps): ReactElement {
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    tabId: string;
    position: "before" | "after";
  } | null>(null);

  const handleTabDragStart = (event: DragEvent<HTMLDivElement>, tabId: string): void => {
    event.dataTransfer.setData(TAB_DRAG_MIME, tabId);
    event.dataTransfer.setData("text/plain", tabId);
    event.dataTransfer.effectAllowed = "move";
    setDraggingTabId(tabId);
  };

  const handleTabDragOver = (event: DragEvent<HTMLDivElement>, targetTabId: string): void => {
    if (!draggingTabId && !event.dataTransfer.types.includes(TAB_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (draggingTabId === targetTabId) {
      setDropIndicator(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientX - rect.left < rect.width / 2 ? "before" : "after";
    setDropIndicator((prev) =>
      prev?.tabId === targetTabId && prev.position === position
        ? prev
        : { tabId: targetTabId, position }
    );
  };

  const handleTabDrop = (event: DragEvent<HTMLDivElement>, targetTabId: string): void => {
    event.preventDefault();
    const sourceTabId = event.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientX - rect.left < rect.width / 2 ? "before" : "after";
    setDraggingTabId(null);
    setDropIndicator(null);
    if (!sourceTabId || sourceTabId === targetTabId) return;
    onReorderTabs(sourceTabId, targetTabId, position);
  };

  const handleTabDragEnd = (): void => {
    setDraggingTabId(null);
    setDropIndicator(null);
  };

  const totalRoomUnread = allRooms.reduce((sum, r) => sum + (unreadByRoom[r.id]?.count ?? 0), 0);
  const hasAnyRoomMention = allRooms.some((r) => Boolean(unreadByRoom[r.id]?.hasMention));

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-[#f3f3f5] px-2.5 select-none dark:bg-sidebar">
      {/* Left: Sidebar Toggle + Tab History Back/Forward */}
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={sidebarOpen ? "收起左侧边栏" : "展开左侧边栏"}
          title={
            !sidebarOpen && totalRoomUnread > 0
              ? `展开左侧边栏（${totalRoomUnread} 条未读群消息）`
              : sidebarOpen
                ? "收起左侧边栏"
                : "展开左侧边栏"
          }
          onClick={onToggleSidebar}
          className="relative size-7 rounded-lg text-muted-foreground hover:text-foreground"
        >
          {sidebarOpen ? (
            <PanelLeftCloseIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <>
              <PanelLeftOpenIcon aria-hidden="true" className="size-3.5" />
              {totalRoomUnread > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute -top-0.5 -right-0.5 flex min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] leading-[14px] font-bold text-white tabular-nums ring-2 ring-[#f3f3f5] dark:ring-sidebar",
                    hasAnyRoomMention ? "bg-amber-500" : "bg-rose-500"
                  )}
                >
                  {totalRoomUnread > 99 ? "99+" : totalRoomUnread}
                </span>
              )}
            </>
          )}
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="后退标签页"
          title="上一个标签页"
          disabled={!canGoBack}
          onClick={onGoBack}
          className="size-7 rounded-lg text-muted-foreground"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="前进标签页"
          title="下一个标签页"
          disabled={!canGoForward}
          onClick={onGoForward}
          className="size-7 rounded-lg text-muted-foreground"
        >
          <ArrowRightIcon aria-hidden="true" className="size-3.5" />
        </Button>
      </div>

      {/* Browser-Style Draggable Tab Strip */}
      <div
        role="tablist"
        aria-label="工作区标签页"
        className="flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-1 overflow-x-auto py-1 [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const room =
            tab.kind === "room" || tab.kind === "room-thread" ? roomsById[tab.roomId] : undefined;
          const roomThread =
            tab.kind === "room-thread"
              ? (threadsByRoom[tab.roomId] ?? []).find((t) => t.id === tab.threadId)
              : undefined;
          const customAgent =
            tab.kind === "agent" && tab.targetKind === "custom"
              ? customAgentsById[tab.targetId]
              : undefined;
          const agentRuntime =
            tab.kind === "agent" && tab.targetKind === "runtime"
              ? runtimesById[tab.targetId]
              : undefined;
          const task =
            tab.kind === "task" || tab.kind === "task-session" ? tasksById[tab.taskId] : undefined;
          const taskSession =
            tab.kind === "task-session" ? taskSessionsById[tab.sessionId] : undefined;

          const label =
            tab.kind === "secretary"
              ? "kova"
              : tab.kind === "settings"
                ? "设置"
                : tab.kind === "board"
                  ? "任务看板"
                  : tab.kind === "files"
                    ? "工作区文件"
                    : tab.kind === "room"
                      ? (room?.name ?? "群聊")
                      : tab.kind === "room-thread"
                        ? (roomThread?.title ?? "会话已关闭")
                        : tab.kind === "agent"
                          ? tab.targetKind === "custom"
                            ? (customAgent?.name ?? "智能体")
                            : (agentRuntime?.displayName ?? "本地智能体")
                          : tab.kind === "task-session"
                            ? task && taskSession
                              ? `${task.code} · ${taskSession.title}`
                              : (taskSession?.title ?? "会话已关闭")
                            : task
                              ? `${task.code}: ${task.title}`
                              : "任务已删除";

          const roomUnread =
            tab.kind === "room"
              ? (unreadByRoom[tab.roomId] ?? { count: 0, hasMention: false })
              : { count: 0, hasMention: false };
          const hasRoomUnread = roomUnread.count > 0 && !isActive;
          const canClose = tabs.length > 1;
          const isDragging = draggingTabId === tab.id;
          const showDropBefore =
            dropIndicator?.tabId === tab.id && dropIndicator.position === "before";
          const showDropAfter =
            dropIndicator?.tabId === tab.id && dropIndicator.position === "after";

          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              draggable
              onDragStart={(event) => handleTabDragStart(event, tab.id)}
              onDragOver={(event) => handleTabDragOver(event, tab.id)}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDropIndicator((prev) => (prev?.tabId === tab.id ? null : prev));
                }
              }}
              onDrop={(event) => handleTabDrop(event, tab.id)}
              onDragEnd={handleTabDragEnd}
              onClick={() => onSelectTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectTab(tab.id);
                }
              }}
              className={cn(
                "group relative flex h-8 max-w-[230px] shrink-0 cursor-grab items-center gap-1.5 rounded-lg px-2.5 text-xs transition-all active:cursor-grabbing",
                isActive
                  ? "border border-border/80 bg-background font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                  : hasRoomUnread
                    ? roomUnread.hasMention
                      ? "border border-amber-500/35 bg-amber-500/10 font-semibold text-foreground hover:bg-amber-500/15"
                      : "border border-rose-500/30 bg-rose-500/[0.08] font-semibold text-foreground hover:bg-rose-500/[0.13]"
                    : "border border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground",
                isDragging && "opacity-45"
              )}
            >
              {showDropBefore && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 bottom-1 -left-1 w-0.5 rounded-full bg-foreground"
                />
              )}
              {showDropAfter && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 -right-1 bottom-1 w-0.5 rounded-full bg-foreground"
                />
              )}

              {tab.kind === "secretary" ? (
                <KovaAvatar className="size-4" />
              ) : tab.kind === "settings" ? (
                <SettingsIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/75" />
              ) : tab.kind === "board" ? (
                <ClipboardCheckIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-foreground/75"
                />
              ) : tab.kind === "files" ? (
                <FolderOpenIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-foreground/75"
                />
              ) : tab.kind === "room" ? (
                <HashIcon
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 shrink-0",
                    hasRoomUnread
                      ? roomUnread.hasMention
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-rose-500"
                      : "text-muted-foreground"
                  )}
                />
              ) : tab.kind === "room-thread" ? (
                roomThread?.kind === "team" ? (
                  <UsersIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400"
                  />
                ) : roomThread?.agentSource === "runtime" ? (
                  <ProductBrandIcon hint={roomThread.brandHint} className="size-3.5 shrink-0" />
                ) : (
                  <MessageSquareTextIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400"
                  />
                )
              ) : tab.kind === "agent" ? (
                tab.targetKind === "runtime" ? (
                  <ProductBrandIcon
                    hint={agentRuntime ? getLocalCliBrandHint(agentRuntime.provider) : "pi"}
                    className="size-3.5 shrink-0"
                  />
                ) : (
                  <BotIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                )
              ) : tab.kind === "task-session" ? (
                <PlayIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 fill-emerald-600 text-emerald-600 dark:fill-emerald-400 dark:text-emerald-400"
                />
              ) : task ? (
                <TaskStatusIcon status={task.status} className="size-3.5 shrink-0" />
              ) : null}

              <span className="min-w-0 truncate">{label}</span>

              {hasRoomUnread && (
                <span className="flex shrink-0 items-center gap-1">
                  {roomUnread.hasMention && (
                    <span
                      className="rounded bg-amber-500/20 px-1 py-px text-[9.5px] font-semibold text-amber-700 dark:text-amber-300"
                      title="有人 @ 了你"
                    >
                      @
                    </span>
                  )}
                  <span className="min-w-[16px] rounded-full bg-rose-500 px-1.5 py-px text-center text-[10px] font-semibold text-white tabular-nums">
                    {roomUnread.count > 99 ? "99+" : roomUnread.count}
                  </span>
                </span>
              )}

              {canClose && (
                <button
                  type="button"
                  draggable={false}
                  aria-label={`关闭标签页 ${label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  className={cn(
                    "ms-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                    isActive ? "opacity-75 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                  )}
                >
                  <XIcon aria-hidden="true" className="size-3" />
                </button>
              )}
            </div>
          );
        })}

        {/* Quick Open Tab (+) Menu */}
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="打开新标签页"
                title="打开标签页"
                className="size-7 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
              />
            }
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="start" className="w-52">
            <MenuGroup>
              <MenuGroupLabel>功能视图</MenuGroupLabel>
              <MenuItem closeOnClick onClick={onOpenSecretaryTab}>
                <KovaAvatar className="size-4" />
                打开 kova
              </MenuItem>
              <MenuItem closeOnClick onClick={onOpenBoardTab}>
                <ClipboardCheckIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                打开任务看板
              </MenuItem>
              <MenuItem closeOnClick onClick={onOpenFilesTab}>
                <FolderOpenIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                打开工作区文件
              </MenuItem>
              <MenuItem closeOnClick onClick={onOpenSettingsTab}>
                <SettingsIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                打开设置
              </MenuItem>
            </MenuGroup>
            {rooms.length > 0 && (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>打开群聊</MenuGroupLabel>
                  {rooms.map((r) => {
                    const info = unreadByRoom[r.id];
                    const showBadge = (info?.count ?? 0) > 0;
                    return (
                      <MenuItem key={r.id} closeOnClick onClick={() => onOpenRoomTab(r.id)}>
                        <HashIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{r.name}</span>
                        {showBadge && (
                          <span className="ms-auto min-w-[16px] rounded-full bg-rose-500 px-1.5 py-px text-center text-[10px] font-semibold text-white tabular-nums">
                            {info!.count > 99 ? "99+" : info!.count}
                          </span>
                        )}
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
              </>
            )}
          </MenuPopup>
        </Menu>
      </div>

      {/* Right: Realtime Status + Persistent Unread Summary + Desktop Notification Permission */}
      <div className="flex shrink-0 items-center gap-1.5">
        <RealtimeStatusIndicator connected={realtimeConnected} />
        <UnreadMessagesMenu
          allRooms={allRooms}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          messagesByRoom={messagesByRoom}
          unreadByRoom={unreadByRoom}
          onOpenRoomTab={onOpenRoomTab}
          onMarkAllRoomsRead={onMarkAllRoomsRead}
        />
        <NotificationPermissionButton onOpenNotificationSettings={onOpenNotificationSettings} />
      </div>
    </header>
  );
}
