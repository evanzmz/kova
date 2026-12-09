"use client";

import {
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  CheckCheckIcon,
  HashIcon,
  MessageSquareDotIcon,
  SettingsIcon,
  Volume2Icon,
  VolumeXIcon,
  WifiOffIcon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  playNotificationChime,
  requestBrowserNotificationPermission,
  showBrowserRoomNotification,
  updateNotificationPreferences,
  useBrowserNotificationStatus,
  useNotificationPreferences,
} from "@/lib/browser-notifications";
import { formatRoomMessagePreview } from "@/lib/room-toast";
import { formatRelativeUpdate } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { ChatMessageItem, Room, Workspace } from "@/types/workbench";

interface UnreadMessagesMenuProps {
  allRooms: Room[];
  workspaces: Workspace[];
  activeWorkspaceId: string;
  messagesByRoom: Record<string, ChatMessageItem[]>;
  unreadByRoom: Record<string, { count: number; hasMention: boolean }>;
  onOpenRoomTab: (roomId: string) => void;
  onMarkAllRoomsRead: (roomIds: string[]) => void;
}

export function UnreadMessagesMenu({
  allRooms,
  workspaces,
  activeWorkspaceId,
  messagesByRoom,
  unreadByRoom,
  onOpenRoomTab,
  onMarkAllRoomsRead,
}: UnreadMessagesMenuProps): ReactElement | null {
  const [open, setOpen] = useState(false);

  const workspacesById = useMemo(
    () => new Map(workspaces.map((ws) => [ws.id, ws.name])),
    [workspaces]
  );

  const unreadEntries = useMemo(() => {
    const entries: {
      room: Room;
      workspaceName?: string;
      count: number;
      hasMention: boolean;
      latestMessage?: ChatMessageItem;
      latestMs: number;
    }[] = [];

    for (const room of allRooms) {
      const info = unreadByRoom[room.id];
      if (!info || info.count <= 0) continue;
      const list = messagesByRoom[room.id] ?? [];
      const latestMessage = list[list.length - 1];
      const latestMs = latestMessage ? new Date(latestMessage.createdAt).getTime() : 0;
      entries.push({
        room,
        workspaceName:
          room.workspaceId !== activeWorkspaceId ? workspacesById.get(room.workspaceId) : undefined,
        count: info.count,
        hasMention: info.hasMention,
        latestMessage,
        latestMs: Number.isFinite(latestMs) ? latestMs : 0,
      });
    }

    return entries.sort((a, b) => {
      if (a.hasMention !== b.hasMention) return a.hasMention ? -1 : 1;
      return b.latestMs - a.latestMs;
    });
  }, [allRooms, unreadByRoom, messagesByRoom, activeWorkspaceId, workspacesById]);

  const totalUnread = unreadEntries.reduce((sum, item) => sum + item.count, 0);
  const hasAnyMention = unreadEntries.some((item) => item.hasMention);

  if (totalUnread <= 0) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`有 ${totalUnread} 条未读群聊消息，点击查看`}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold shadow-2xs transition-colors",
              hasAnyMention
                ? "border-amber-500/45 bg-amber-500/15 text-amber-800 hover:bg-amber-500/22 dark:text-amber-200"
                : "border-rose-500/40 bg-rose-500/12 text-rose-700 hover:bg-rose-500/20 dark:text-rose-200"
            )}
          />
        }
      >
        <span className="relative flex size-2 shrink-0">
          <span
            aria-hidden="true"
            className={cn(
              "absolute inline-flex size-full animate-ping rounded-full opacity-75",
              hasAnyMention ? "bg-amber-500" : "bg-rose-500"
            )}
          />
          <span
            aria-hidden="true"
            className={cn(
              "relative inline-flex size-2 rounded-full",
              hasAnyMention ? "bg-amber-500" : "bg-rose-500"
            )}
          />
        </span>
        <MessageSquareDotIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="tabular-nums">
          {hasAnyMention
            ? `@提及 · ${totalUnread > 99 ? "99+" : totalUnread}`
            : `${totalUnread > 99 ? "99+" : totalUnread} 条未读`}
        </span>
      </PopoverTrigger>

      <PopoverPopup align="end" className="w-80 overflow-hidden p-0">
        <div className="flex items-center justify-between border-b px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-foreground">未读群聊消息</span>
            <Badge variant={hasAnyMention ? "warning" : "destructive"} size="sm">
              {totalUnread > 99 ? "99+" : totalUnread}
            </Badge>
          </div>
          <button
            type="button"
            onClick={() => {
              onMarkAllRoomsRead(unreadEntries.map((entry) => entry.room.id));
              setOpen(false);
            }}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <CheckCheckIcon aria-hidden="true" className="size-3" />
            <span>全部已读</span>
          </button>
        </div>

        <div className="max-h-80 divide-y overflow-y-auto">
          {unreadEntries.map((entry) => (
            <button
              key={entry.room.id}
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenRoomTab(entry.room.id);
              }}
              className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/65"
            >
              <span
                className={cn(
                  "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg",
                  entry.hasMention
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                    : "bg-rose-500/12 text-rose-600 dark:text-rose-300"
                )}
              >
                <HashIcon aria-hidden="true" className="size-3.5" />
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                    {entry.room.name}
                  </span>
                  {entry.workspaceName && (
                    <span className="shrink-0 rounded bg-muted px-1 py-px text-[9.5px] font-medium text-muted-foreground">
                      {entry.workspaceName}
                    </span>
                  )}
                  {entry.hasMention && (
                    <span className="shrink-0 rounded bg-amber-500/20 px-1 py-px text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                      @你
                    </span>
                  )}
                  <span className="min-w-[18px] shrink-0 rounded-full bg-rose-500 px-1.5 py-px text-center text-[10px] font-semibold text-white tabular-nums">
                    {entry.count > 99 ? "99+" : entry.count}
                  </span>
                </span>

                {entry.latestMessage && (
                  <span className="mt-0.5 flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-foreground/85">
                        {entry.latestMessage.senderName}：
                      </span>
                      {formatRoomMessagePreview(entry.latestMessage)}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground/80 tabular-nums">
                      {formatRelativeUpdate(entry.latestMessage.createdAt)
                        .replace(/^更新于\s*/, "")
                        .replace("前", "")}
                    </span>
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

interface NotificationPermissionButtonProps {
  onOpenNotificationSettings: () => void;
}

export function NotificationPermissionButton({
  onOpenNotificationSettings,
}: NotificationPermissionButtonProps): ReactElement {
  const status = useBrowserNotificationStatus();
  const prefs = useNotificationPreferences();
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const handleEnableClick = async (): Promise<void> => {
    if (requesting) return;
    setRequesting(true);
    try {
      const next = await requestBrowserNotificationPermission();
      if (next === "granted") {
        playNotificationChime(false);
        showBrowserRoomNotification({
          roomId: "kova-permission-test",
          roomName: "桌面通知已开启",
          senderName: "kova",
          body: "切换到其他标签页或窗口时，新的群聊消息也会第一时间提醒你。",
          isMentioned: false,
          force: true,
        });
      } else {
        setOpen(true);
      }
    } finally {
      setRequesting(false);
    }
  };

  if (status === "default") {
    return (
      <button
        type="button"
        disabled={requesting}
        onClick={() => void handleEnableClick()}
        title="点击开启浏览器桌面通知，切换窗口或标签页也能第一时间收到消息提醒"
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/20 dark:text-amber-200"
      >
        <BellRingIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="hidden sm:inline">{requesting ? "请求中…" : "开启桌面通知"}</span>
      </button>
    );
  }

  const isDesktopActive = status === "granted" && prefs.desktopEnabled;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="消息通知设置"
            title={
              status === "denied"
                ? "浏览器通知权限已被屏蔽，点击查看开启方式"
                : isDesktopActive
                  ? "桌面通知已开启"
                  : "消息通知设置"
            }
            className="relative size-7 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
          />
        }
      >
        {status === "denied" || !isDesktopActive ? (
          <BellOffIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <BellIcon aria-hidden="true" className="size-3.5" />
        )}
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-1 right-1 size-1.5 rounded-full",
            status === "denied"
              ? "bg-amber-500"
              : isDesktopActive
                ? "bg-emerald-500"
                : "bg-muted-foreground/45"
          )}
        />
      </PopoverTrigger>

      <PopoverPopup align="end" className="w-80 space-y-3 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-foreground">群聊消息提醒</div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {status === "granted"
                ? "浏览器桌面通知权限已开启"
                : status === "denied"
                  ? "浏览器已禁止通知权限，请在地址栏站点设置中允许通知"
                  : status === "insecure"
                    ? "当前非 HTTPS / localhost 安全上下文，浏览器暂不支持系统通知"
                    : "当前浏览器不支持桌面通知，页面内提醒仍正常生效"}
            </p>
          </div>
          <Badge
            size="sm"
            variant={
              status === "granted" ? "success" : status === "denied" ? "warning" : "secondary"
            }
          >
            {status === "granted"
              ? "已授权"
              : status === "denied"
                ? "已屏蔽"
                : status === "insecure"
                  ? "需安全连接"
                  : "不支持"}
          </Badge>
        </div>

        <div className="space-y-2.5 border-t pt-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-foreground">浏览器桌面通知</div>
              <div className="text-[11px] text-muted-foreground">
                切到其他标签页或软件时弹出系统通知
              </div>
            </div>
            <Switch
              checked={isDesktopActive}
              disabled={status !== "granted"}
              onCheckedChange={(checked) =>
                updateNotificationPreferences({ desktopEnabled: Boolean(checked) })
              }
            />
          </div>

          {isDesktopActive && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 p-1">
              <button
                type="button"
                onClick={() => updateNotificationPreferences({ desktopMode: "all" })}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  prefs.desktopMode === "all"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                全部群消息
              </button>
              <button
                type="button"
                onClick={() => updateNotificationPreferences({ desktopMode: "mention_only" })}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  prefs.desktopMode === "mention_only"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                仅 @提及我
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {prefs.soundEnabled ? (
                <Volume2Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              ) : (
                <VolumeXIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              )}
              <div>
                <div className="font-medium text-foreground">新消息提示音</div>
                <div className="text-[11px] text-muted-foreground">未在当前群聊时轻声提示</div>
              </div>
            </div>
            <Switch
              checked={prefs.soundEnabled}
              onCheckedChange={(checked) =>
                updateNotificationPreferences({ soundEnabled: Boolean(checked) })
              }
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t pt-2.5">
          {status === "granted" ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                playNotificationChime(true);
                showBrowserRoomNotification({
                  roomId: "kova-test-notification",
                  roomName: "通知测试",
                  senderName: "kova",
                  body: "这是一条测试通知：新群聊消息到达时将按此样式弹出提醒。",
                  isMentioned: true,
                  force: true,
                });
              }}
            >
              发送测试通知
            </Button>
          ) : (
            <span className="text-[11px] text-muted-foreground">页面内高亮与弹窗始终开启</span>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenNotificationSettings();
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <SettingsIcon aria-hidden="true" className="size-3" />
            <span>详细设置</span>
          </button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function RealtimeStatusIndicator({
  connected,
}: {
  connected: boolean;
}): ReactElement | null {
  if (connected) return null;
  return (
    <span
      title="实时消息推送通道正在重连，重连后将自动同步新消息"
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-800 dark:text-amber-200"
    >
      <WifiOffIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="hidden md:inline">实时重连中</span>
    </span>
  );
}
