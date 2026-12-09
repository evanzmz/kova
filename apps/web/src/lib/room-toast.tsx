"use client";

import { AtSignIcon, MessageSquareDotIcon } from "lucide-react";
import { type ToastData, toastManager } from "@/components/ui/toast";
import {
  closeBrowserRoomNotification,
  markMessageNotifiedOnce,
  playNotificationChime,
  showBrowserRoomNotification,
} from "@/lib/browser-notifications";
import type { ChatMessageItem } from "@/types/workbench";

interface ActiveRoomToastState {
  toastId: string;
  count: number;
  hasMention: boolean;
}

const activeRoomToastByRoom = new Map<string, ActiveRoomToastState>();

export function formatRoomMessagePreview(message: ChatMessageItem): string {
  const collapsed = message.content.replace(/\s+/g, " ").trim();
  if (collapsed) {
    return collapsed.length > 84 ? `${collapsed.slice(0, 84)}…` : collapsed;
  }
  const attachmentCount = message.attachments?.length ?? 0;
  if (attachmentCount > 0) {
    return `发送了 ${attachmentCount} 个附件`;
  }
  return "发来了一条新消息";
}

export function notifyIncomingRoomMessage(params: {
  roomId: string;
  roomName: string;
  workspaceName?: string;
  message: ChatMessageItem;
  isMentioned: boolean;
  onOpenRoom: (roomId: string) => void;
}): void {
  if (typeof window === "undefined") return;

  const { roomId, roomName, workspaceName, message, isMentioned, onOpenRoom } = params;
  if (!markMessageNotifiedOnce(message.id)) {
    return;
  }

  const preview = formatRoomMessagePreview(message);

  // Audio chime & OS Desktop Notification (when window is unfocused / hidden)
  playNotificationChime(isMentioned);
  showBrowserRoomNotification({
    roomId,
    roomName,
    workspaceName,
    senderName: message.senderName,
    body: preview,
    isMentioned,
    onOpenRoom,
  });

  // High-contrast in-page toast (deduplicated & accumulated per room)
  const prev = activeRoomToastByRoom.get(roomId);
  const nextCount = (prev?.count ?? 0) + 1;
  const nextMention = Boolean(prev?.hasMention || isMentioned);
  const stableId = `room-msg-${roomId}`;

  const titleNode = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        className={
          nextMention
            ? "inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-amber-500/20 text-amber-700 dark:text-amber-300"
            : "inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-400"
        }
      >
        {nextMention ? (
          <AtSignIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <MessageSquareDotIcon aria-hidden="true" className="size-3.5" />
        )}
      </span>
      <span className="truncate text-[13px] font-semibold text-foreground">#{roomName}</span>
      {workspaceName && (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {workspaceName}
        </span>
      )}
      {nextMention && (
        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          @了你
        </span>
      )}
      {nextCount > 1 && (
        <span className="shrink-0 rounded-full bg-rose-500 px-1.5 py-px text-[10px] font-semibold text-white tabular-nums">
          +{nextCount}
        </span>
      )}
    </span>
  );

  const descriptionNode = (
    <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-foreground/85">
      <span className="font-medium text-foreground">{message.senderName}：</span>
      <span className="text-muted-foreground">{preview}</span>
    </span>
  );

  const openAndDismiss = () => {
    toastManager.close(stableId);
    activeRoomToastByRoom.delete(roomId);
    onOpenRoom(roomId);
  };

  const createdId = toastManager.add<ToastData>({
    id: stableId,
    title: titleNode,
    description: descriptionNode,
    type: nextMention ? "warning" : "info",
    timeout: nextMention ? 12_000 : 8_500,
    data: {
      hideIcon: true,
      showClose: true,
      className: nextMention
        ? "border-amber-500/50 border-l-4 border-l-amber-500 bg-card shadow-xl ring-1 ring-amber-500/20 cursor-pointer"
        : "border-rose-500/40 border-l-4 border-l-rose-500 bg-card shadow-xl ring-1 ring-rose-500/15 cursor-pointer",
      rootProps: {
        onClick: (event) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('[data-slot="toast-close"], [data-slot="toast-action"]')) return;
          openAndDismiss();
        },
      },
    },
    actionProps: {
      children: "查看",
      onClick: openAndDismiss,
    },
    onClose: () => {
      if (activeRoomToastByRoom.get(roomId)?.toastId === stableId) {
        activeRoomToastByRoom.delete(roomId);
      }
    },
  });

  if (createdId) {
    activeRoomToastByRoom.set(roomId, {
      toastId: createdId,
      count: nextCount,
      hasMention: nextMention,
    });
  }
}

export function dismissRoomMessageToast(roomId: string): void {
  closeBrowserRoomNotification(roomId);
  const existing = activeRoomToastByRoom.get(roomId);
  if (!existing) return;
  toastManager.close(existing.toastId);
  activeRoomToastByRoom.delete(roomId);
}
