"use client";

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

export type RoomSidePanelBucket = "tab" | "thread" | "team";

const STORAGE_KEY = "kova.roomSidePanelWidths";
const MIN_CHAT_FEED_WIDTH = 360;
const MAX_SIDE_PANEL_WIDTH = 960;

const MIN_WIDTH_BY_BUCKET: Record<RoomSidePanelBucket, number> = {
  tab: 280,
  thread: 320,
  team: 360,
};

type StoredSidePanelWidths = Partial<Record<RoomSidePanelBucket, number>>;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function readStoredWidths(): StoredSidePanelWidths {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    const result: StoredSidePanelWidths = {};
    for (const key of ["tab", "thread", "team"] as const) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        result[key] = Math.round(value);
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeStoredWidths(widths: StoredSidePanelWidths): void {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(widths).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function measureAvailableSplitWidth(container: HTMLElement | null): number | null {
  if (!container) return null;
  const containerWidth = container.clientWidth;
  if (containerWidth <= 0) return null;
  const rail = container.querySelector<HTMLElement>('[aria-label="活跃任务会话栏"]');
  const railWidth = rail?.offsetWidth ?? 0;
  return Math.max(0, containerWidth - railWidth);
}

interface UseRoomSidePanelResizeOptions {
  bucket: RoomSidePanelBucket;
  splitContainerRef: RefObject<HTMLDivElement | null>;
  sidePanelRef: RefObject<HTMLElement | null>;
  enabled: boolean;
}

interface UseRoomSidePanelResizeResult {
  width: number | null;
  minWidth: number;
  maxWidth: number;
  isResizing: boolean;
  onResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizeDoubleClick: () => void;
  onResizeKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
}

export function useRoomSidePanelResize({
  bucket,
  splitContainerRef,
  sidePanelRef,
  enabled,
}: UseRoomSidePanelResizeOptions): UseRoomSidePanelResizeResult {
  const [storedWidths, setStoredWidths] = useState<StoredSidePanelWidths>(readStoredWidths);
  const [availableSplitWidth, setAvailableSplitWidth] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const container = splitContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const updateAvailable = (): void => {
      const next = measureAvailableSplitWidth(container);
      setAvailableSplitWidth((prev) => (prev === next ? prev : next));
    };

    const observer = new ResizeObserver(updateAvailable);
    observer.observe(container);
    return () => observer.disconnect();
  }, [enabled, splitContainerRef]);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

  const minWidth = MIN_WIDTH_BY_BUCKET[bucket];
  const maxWidth =
    availableSplitWidth !== null
      ? Math.min(
          MAX_SIDE_PANEL_WIDTH,
          Math.max(minWidth, availableSplitWidth - MIN_CHAT_FEED_WIDTH)
        )
      : MAX_SIDE_PANEL_WIDTH;

  const rawWidth = storedWidths[bucket] ?? null;
  const width = rawWidth !== null ? Math.round(clamp(rawWidth, minWidth, maxWidth)) : null;

  const resetBucketWidth = useCallback(() => {
    setStoredWidths((prev) => {
      if (prev[bucket] === undefined) return prev;
      const next = { ...prev };
      delete next[bucket];
      writeStoredWidths(next);
      return next;
    });
  }, [bucket]);

  const onResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const panelEl = sidePanelRef.current;
      if (!panelEl) return;

      event.preventDefault();
      cleanupDragRef.current?.();

      const startX = event.clientX;
      const startWidth = panelEl.getBoundingClientRect().width;
      let latestWidth = Math.round(startWidth);
      let hasMoved = false;

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setIsResizing(true);

      const getLiveMaxWidth = (): number => {
        const available = measureAvailableSplitWidth(splitContainerRef.current);
        if (available === null) return MAX_SIDE_PANEL_WIDTH;
        return Math.min(MAX_SIDE_PANEL_WIDTH, Math.max(minWidth, available - MIN_CHAT_FEED_WIDTH));
      };

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const deltaX = startX - moveEvent.clientX;
        if (!hasMoved && Math.abs(deltaX) < 2) return;
        hasMoved = true;

        const liveMax = getLiveMaxWidth();
        const nextWidth = Math.round(clamp(startWidth + deltaX, minWidth, liveMax));
        latestWidth = nextWidth;
        setStoredWidths((prev) =>
          prev[bucket] === nextWidth ? prev : { ...prev, [bucket]: nextWidth }
        );
      };

      const teardown = (): void => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", finishDrag);
        window.removeEventListener("pointercancel", finishDrag);
        window.removeEventListener("blur", finishDrag);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        cleanupDragRef.current = null;
      };

      const finishDrag = (): void => {
        teardown();
        setIsResizing(false);
        if (hasMoved) {
          setStoredWidths((prev) => {
            const next = { ...prev, [bucket]: latestWidth };
            writeStoredWidths(next);
            return next;
          });
        }
      };

      cleanupDragRef.current = teardown;

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", finishDrag);
      window.addEventListener("pointercancel", finishDrag);
      window.addEventListener("blur", finishDrag);
    },
    [bucket, minWidth, sidePanelRef, splitContainerRef]
  );

  const onResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        resetBucketWidth();
        return;
      }

      const step = event.shiftKey ? 48 : 16;
      const baseWidth =
        width ?? Math.round(sidePanelRef.current?.getBoundingClientRect().width ?? minWidth);

      let nextWidth: number;
      if (event.key === "ArrowLeft") {
        nextWidth = clamp(baseWidth + step, minWidth, maxWidth);
      } else if (event.key === "ArrowRight") {
        nextWidth = clamp(baseWidth - step, minWidth, maxWidth);
      } else if (event.key === "Home") {
        nextWidth = minWidth;
      } else if (event.key === "End") {
        nextWidth = maxWidth;
      } else {
        return;
      }

      event.preventDefault();
      const rounded = Math.round(nextWidth);
      setStoredWidths((prev) => {
        const next = { ...prev, [bucket]: rounded };
        writeStoredWidths(next);
        return next;
      });
    },
    [bucket, maxWidth, minWidth, resetBucketWidth, sidePanelRef, width]
  );

  return {
    width,
    minWidth,
    maxWidth,
    isResizing,
    onResizePointerDown,
    onResizeDoubleClick: resetBucketWidth,
    onResizeKeyDown,
  };
}
