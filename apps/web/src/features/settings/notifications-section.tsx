"use client";

import {
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  CheckCircle2Icon,
  InfoIcon,
  Volume2Icon,
} from "lucide-react";
import { type ReactElement, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  playNotificationChime,
  requestBrowserNotificationPermission,
  showBrowserRoomNotification,
  updateNotificationPreferences,
  useBrowserNotificationStatus,
  useNotificationPreferences,
} from "@/lib/browser-notifications";
import { notifyIncomingRoomMessage } from "@/lib/room-toast";
import { cn } from "@/lib/utils";

export function NotificationsSection(): ReactElement {
  const status = useBrowserNotificationStatus();
  const prefs = useNotificationPreferences();
  const [requesting, setRequesting] = useState(false);

  const handleRequestPermission = async (): Promise<void> => {
    if (requesting) return;
    setRequesting(true);
    try {
      const next = await requestBrowserNotificationPermission();
      if (next === "granted") {
        playNotificationChime(false);
        showBrowserRoomNotification({
          roomId: "kova-settings-permission-test",
          roomName: "桌面通知已就绪",
          senderName: "kova",
          body: "当你在其他标签页或桌面应用工作时，新的群聊消息会通过系统通知及时提醒你。",
          isMentioned: false,
          force: true,
        });
      }
    } finally {
      setRequesting(false);
    }
  };

  const handleTestAll = (): void => {
    playNotificationChime(true);
    notifyIncomingRoomMessage({
      roomId: "kova-settings-preview",
      roomName: "综合讨论",
      message: {
        id: `test-toast-${Date.now()}`,
        roomId: "kova-settings-preview",
        senderId: "system-test",
        senderName: "同事示例",
        senderHandle: "teammate",
        senderKind: "human",
        content: "@你 请帮忙看一下最新联调接口返回的结果，谢谢！",
        createdAt: new Date().toISOString(),
      },
      isMentioned: true,
      onOpenRoom: () => {},
    });
    if (status === "granted") {
      showBrowserRoomNotification({
        roomId: "kova-settings-preview",
        roomName: "综合讨论",
        senderName: "同事示例",
        body: "@你 请帮忙看一下最新联调接口返回的结果，谢谢！",
        isMentioned: true,
        force: true,
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">消息提醒与桌面通知</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          配置群聊新消息、@提及提醒、提示音与浏览器系统桌面通知。即使切换到其他浏览器标签页或软件窗口，也能第一时间感知他人发来的消息。
        </p>
      </div>

      {/* Browser Permission Card */}
      <div className="rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-xl border",
                status === "granted"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                  : status === "default"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                    : "border-border bg-muted text-muted-foreground"
              )}
            >
              {status === "granted" ? (
                <BellIcon aria-hidden="true" className="size-5" />
              ) : status === "default" ? (
                <BellRingIcon aria-hidden="true" className="size-5" />
              ) : (
                <BellOffIcon aria-hidden="true" className="size-5" />
              )}
            </span>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">浏览器桌面通知权限</h3>
                <Badge
                  size="sm"
                  variant={
                    status === "granted"
                      ? "success"
                      : status === "default" || status === "denied"
                        ? "warning"
                        : "secondary"
                  }
                >
                  {status === "granted"
                    ? "已开启"
                    : status === "default"
                      ? "待授权"
                      : status === "denied"
                        ? "已被浏览器屏蔽"
                        : status === "insecure"
                          ? "当前地址未启用 HTTPS"
                          : "浏览器不支持"}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {status === "granted"
                  ? "浏览器已授权接收系统桌面通知。当你切换到其他应用窗口或浏览器标签页时，群聊新消息会自动弹出系统通知，点击即可直接跳回对应群聊。"
                  : status === "default"
                    ? "建议开启浏览器通知权限：这样即使你正在使用 IDE、文档或其他浏览器标签页，别人发来群聊消息时系统桌面也会立刻弹出通知。"
                    : status === "denied"
                      ? "浏览器之前拒绝了通知权限，网页无法再次直接弹窗请求。请点击浏览器地址栏左侧的「站点信息 / 锁图标」，将「通知」设为「允许」后刷新页面。"
                      : status === "insecure"
                        ? "浏览器安全策略仅允许 HTTPS 域名或 localhost 使用桌面通知。如果你通过局域网 IP（http://192.168.x.x）访问，系统通知会被浏览器禁用，但页面内醒目弹窗、标题角标和提示音仍会正常工作。"
                        : "当前环境不支持 Web Notifications API，页面内弹窗、角标与提示音仍正常工作。"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {status === "default" && (
              <Button
                type="button"
                size="sm"
                disabled={requesting}
                onClick={() => void handleRequestPermission()}
                className="gap-1.5"
              >
                <BellRingIcon aria-hidden="true" className="size-3.5" />
                <span>{requesting ? "请求权限中…" : "立即开启桌面通知"}</span>
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={handleTestAll}>
              发送测试提醒
            </Button>
          </div>
        </div>
      </div>

      {/* Preferences Card */}
      <div className="divide-y rounded-2xl border bg-card">
        <div className="flex items-center justify-between gap-4 p-5">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">
              在离开当前窗口或标签页时发送桌面通知
            </div>
            <p className="text-xs text-muted-foreground">
              正在查看并聚焦当前群聊时不会重复打扰；离开窗口、切到其他标签页或其他群聊时自动提醒。
            </p>
          </div>
          <Switch
            checked={status === "granted" && prefs.desktopEnabled}
            disabled={status !== "granted"}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ desktopEnabled: Boolean(checked) })
            }
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">桌面通知触发范围</div>
            <p className="text-xs text-muted-foreground">
              选择哪些消息需要弹出系统桌面通知（页面内未读角标与列表始终实时更新）。
            </p>
          </div>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            <button
              type="button"
              disabled={status !== "granted" || !prefs.desktopEnabled}
              onClick={() => updateNotificationPreferences({ desktopMode: "all" })}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                prefs.desktopMode === "all"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              全部群聊新消息
            </button>
            <button
              type="button"
              disabled={status !== "granted" || !prefs.desktopEnabled}
              onClick={() => updateNotificationPreferences({ desktopMode: "mention_only" })}
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                prefs.desktopMode === "mention_only"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              仅 @提及我时
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 p-5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <Volume2Icon aria-hidden="true" className="size-4 text-muted-foreground" />
              <span>新消息轻提示音</span>
            </div>
            <p className="text-xs text-muted-foreground">
              收到未在当前聚焦查看的群聊新消息时播放简短提示音（@提及 会播放三音阶提醒）。
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => playNotificationChime(false)}
            >
              试听
            </Button>
            <Switch
              checked={prefs.soundEnabled}
              onCheckedChange={(checked) =>
                updateNotificationPreferences({ soundEnabled: Boolean(checked) })
              }
            />
          </div>
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border bg-muted/35 px-4 py-3 text-xs text-muted-foreground">
        {status === "granted" ? (
          <CheckCircle2Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-emerald-500"
          />
        ) : (
          <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        )}
        <div className="space-y-1 leading-relaxed">
          <div className="font-medium text-foreground">关于多维度提醒机制</div>
          <p>
            除了桌面通知外，未读群消息还会同步体现在：页面右上角醒目通知卡片、顶部标签栏常驻「未读群消息」汇总弹窗、跨工作区角标、浏览器标签页数字标题与红点图标，以及群聊内「以下为未读消息」分割线。
          </p>
        </div>
      </div>
    </div>
  );
}
