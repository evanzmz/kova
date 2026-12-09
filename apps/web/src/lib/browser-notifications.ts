"use client";

import { useSyncExternalStore } from "react";

export type BrowserNotificationPermissionState =
  "granted" | "denied" | "default" | "insecure" | "unsupported";

export type DesktopNotificationMode = "all" | "mention_only";

export interface NotificationPreferences {
  desktopEnabled: boolean;
  desktopMode: DesktopNotificationMode;
  soundEnabled: boolean;
  promptDismissed: boolean;
}

const PREFS_STORAGE_KEY = "kova:notification-prefs:v1";

const DEFAULT_PREFS: NotificationPreferences = {
  desktopEnabled: true,
  desktopMode: "all",
  soundEnabled: true,
  promptDismissed: false,
};

let cachedPrefs: NotificationPreferences = DEFAULT_PREFS;
let prefsHydrated = false;
const listeners = new Set<() => void>();
const notifiedMessageIds = new Set<string>();
const activeBrowserNotificationsByRoom = new Map<string, Notification>();
let audioCtx: AudioContext | null = null;
let lastChimeAt = 0;
let defaultFaviconHref: string | null | undefined;
let lastFaviconKey = "";

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function loadPrefsFromStorage(): NotificationPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  if (prefsHydrated) return cachedPrefs;
  prefsHydrated = true;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return cachedPrefs;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    cachedPrefs = {
      desktopEnabled:
        typeof parsed.desktopEnabled === "boolean"
          ? parsed.desktopEnabled
          : DEFAULT_PREFS.desktopEnabled,
      desktopMode: parsed.desktopMode === "mention_only" ? "mention_only" : "all",
      soundEnabled:
        typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : DEFAULT_PREFS.soundEnabled,
      promptDismissed:
        typeof parsed.promptDismissed === "boolean"
          ? parsed.promptDismissed
          : DEFAULT_PREFS.promptDismissed,
    };
  } catch {
    cachedPrefs = DEFAULT_PREFS;
  }
  return cachedPrefs;
}

export function getNotificationPreferences(): NotificationPreferences {
  return loadPrefsFromStorage();
}

export function updateNotificationPreferences(
  patch: Partial<NotificationPreferences>
): NotificationPreferences {
  const current = loadPrefsFromStorage();
  const next: NotificationPreferences = {
    ...current,
    ...patch,
  };
  cachedPrefs = next;
  prefsHydrated = true;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  emitChange();
  return next;
}

export function getBrowserNotificationStatus(): BrowserNotificationPermissionState {
  if (typeof window === "undefined") return "unsupported";
  if (!window.isSecureContext) return "insecure";
  if (!("Notification" in window)) return "unsupported";
  const perm = Notification.permission;
  if (perm === "granted" || perm === "denied" || perm === "default") {
    return perm;
  }
  return "default";
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermissionState> {
  const status = getBrowserNotificationStatus();
  if (status === "unsupported" || status === "insecure") {
    emitChange();
    return status;
  }
  if (status === "granted") {
    updateNotificationPreferences({ desktopEnabled: true, promptDismissed: false });
    return "granted";
  }

  try {
    const result = await new Promise<NotificationPermission>((resolve) => {
      const maybePromise = Notification.requestPermission((perm) => {
        resolve(perm);
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        void maybePromise.then(resolve).catch(() => resolve(Notification.permission));
      }
    });
    if (result === "granted") {
      updateNotificationPreferences({ desktopEnabled: true, promptDismissed: false });
    } else {
      emitChange();
    }
    return getBrowserNotificationStatus();
  } catch {
    emitChange();
    return getBrowserNotificationStatus();
  }
}

export function subscribeNotificationState(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key === PREFS_STORAGE_KEY) {
        prefsHydrated = false;
        loadPrefsFromStorage();
        emitChange();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useNotificationPreferences(): NotificationPreferences {
  return useSyncExternalStore(
    subscribeNotificationState,
    getNotificationPreferences,
    () => DEFAULT_PREFS
  );
}

export function useBrowserNotificationStatus(): BrowserNotificationPermissionState {
  return useSyncExternalStore(
    subscribeNotificationState,
    getBrowserNotificationStatus,
    () => "default"
  );
}

/**
 * Returns true only when the user is currently looking at the exact room tab
 * AND the browser tab is visible AND the browser window has OS focus.
 */
export function isRoomActivelyViewed(activeTabId: string, roomId: string): boolean {
  if (activeTabId !== `room:${roomId}`) return false;
  if (typeof document === "undefined") return true;
  if (document.visibilityState !== "visible" || document.hidden) return false;
  if (typeof document.hasFocus === "function" && !document.hasFocus()) {
    return false;
  }
  return true;
}

/**
 * Records a message ID for notification deduplication across SSE and state-refresh catch-up.
 * Returns true if this message has NOT been notified yet.
 */
export function markMessageNotifiedOnce(messageId: string): boolean {
  if (!messageId) return true;
  if (notifiedMessageIds.has(messageId)) return false;
  notifiedMessageIds.add(messageId);
  if (notifiedMessageIds.size > 600) {
    const oldest = notifiedMessageIds.values().next().value;
    if (oldest) notifiedMessageIds.delete(oldest);
  }
  return true;
}

export function playNotificationChime(isMentioned: boolean): void {
  if (typeof window === "undefined") return;
  const prefs = getNotificationPreferences();
  if (!prefs.soundEnabled) return;

  const now = Date.now();
  if (now - lastChimeAt < 1200) return;
  lastChimeAt = now;

  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume().catch(() => {});
    }

    const start = audioCtx.currentTime;
    const playTone = (freq: number, offset: number, duration: number, peak: number) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start + offset);
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(peak, start + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start + offset);
      osc.stop(start + offset + duration + 0.02);
    };

    if (isMentioned) {
      playTone(659.25, 0, 0.14, 0.055);
      playTone(880, 0.1, 0.16, 0.065);
      playTone(1046.5, 0.21, 0.22, 0.055);
    } else {
      playTone(587.33, 0, 0.12, 0.04);
      playTone(880, 0.08, 0.18, 0.045);
    }
  } catch {
    // Ignore Web Audio autoplay restrictions or unsupported browsers
  }
}

export function showBrowserRoomNotification(params: {
  roomId: string;
  roomName: string;
  workspaceName?: string;
  senderName: string;
  body: string;
  isMentioned: boolean;
  force?: boolean;
  onOpenRoom?: (roomId: string) => void;
}): boolean {
  if (typeof window === "undefined") return false;
  const prefs = getNotificationPreferences();
  const status = getBrowserNotificationStatus();
  if (status !== "granted") return false;
  if (!params.force) {
    if (!prefs.desktopEnabled) return false;
    if (prefs.desktopMode === "mention_only" && !params.isMentioned) return false;
    const isBrowserFocusedAndVisible =
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      !document.hidden &&
      (typeof document.hasFocus !== "function" || document.hasFocus());
    if (isBrowserFocusedAndVisible) return false;
  }

  try {
    const existing = activeBrowserNotificationsByRoom.get(params.roomId);
    existing?.close();

    const wsPrefix = params.workspaceName ? `[${params.workspaceName}] ` : "";
    const title = params.isMentioned
      ? `${wsPrefix}#${params.roomName} · ${params.senderName} @了你`
      : `${wsPrefix}#${params.roomName} · ${params.senderName}`;

    const notification = new Notification(title, {
      body: params.body,
      tag: `kova-room-${params.roomId}`,
      icon: "/favicon.ico",
      requireInteraction: params.isMentioned,
    });

    activeBrowserNotificationsByRoom.set(params.roomId, notification);

    const autoCloseTimer = window.setTimeout(
      () => {
        notification.close();
        if (activeBrowserNotificationsByRoom.get(params.roomId) === notification) {
          activeBrowserNotificationsByRoom.delete(params.roomId);
        }
      },
      params.isMentioned ? 15_000 : 8_000
    );

    notification.onclick = () => {
      window.clearTimeout(autoCloseTimer);
      try {
        window.focus();
      } catch {
        // Ignore window focus restrictions
      }
      notification.close();
      if (activeBrowserNotificationsByRoom.get(params.roomId) === notification) {
        activeBrowserNotificationsByRoom.delete(params.roomId);
      }
      params.onOpenRoom?.(params.roomId);
    };

    notification.onclose = () => {
      window.clearTimeout(autoCloseTimer);
      if (activeBrowserNotificationsByRoom.get(params.roomId) === notification) {
        activeBrowserNotificationsByRoom.delete(params.roomId);
      }
    };

    return true;
  } catch {
    return false;
  }
}

export function closeBrowserRoomNotification(roomId: string): void {
  const existing = activeBrowserNotificationsByRoom.get(roomId);
  if (!existing) return;
  try {
    existing.close();
  } catch {
    // Ignore close errors
  }
  activeBrowserNotificationsByRoom.delete(roomId);
}

/**
 * Draws an unread indicator badge on the browser tab's favicon when `unreadCount > 0`,
 * and restores the original favicon when all messages are read.
 */
export function updateTabFaviconBadge(unreadCount: number, hasMention: boolean): void {
  if (typeof document === "undefined") return;
  const key = unreadCount > 0 ? `${Math.min(unreadCount, 99)}:${hasMention ? 1 : 0}` : "0";
  if (key === lastFaviconKey) return;
  lastFaviconKey = key;

  let link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (defaultFaviconHref === undefined) {
    defaultFaviconHref = link?.getAttribute("href") ?? "/favicon.ico";
  }

  if (unreadCount <= 0) {
    if (link && defaultFaviconHref) {
      link.href = defaultFaviconHref;
    }
    return;
  }

  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }

  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const drawBadge = () => {
    const badgeColor = hasMention ? "#f59e0b" : "#f43f5e";
    const label = unreadCount > 99 ? "99+" : String(unreadCount);
    ctx.save();
    if (label.length >= 3) {
      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.roundRect(14, 2, 48, 30, 15);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 18px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 38, 18);
    } else if (label.length === 2) {
      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.roundRect(20, 2, 42, 32, 16);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 20px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 41, 19);
    } else {
      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.arc(46, 18, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 22px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 46, 19);
    }
    ctx.restore();
    if (link) {
      link.href = canvas.toDataURL("image/png");
    }
  };

  const baseImg = new Image();
  baseImg.crossOrigin = "anonymous";
  baseImg.onload = () => {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(baseImg, 0, 0, size, size);
    drawBadge();
  };
  baseImg.onerror = () => {
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#18181b";
    ctx.beginPath();
    ctx.roundRect(4, 4, 56, 56, 14);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 32px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("K", 32, 34);
    drawBadge();
  };
  baseImg.src = defaultFaviconHref || "/favicon.ico";
}
