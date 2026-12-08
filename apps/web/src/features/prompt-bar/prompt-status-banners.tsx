"use client";

import { XIcon } from "lucide-react";
import type { ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PromptStatusBannersProps {
  commandNotice?: { tone: "info" | "error"; text: string } | null;
  onDismissNotice?: () => void;
  errorBanner?: string | null;
  errorActionLabel?: string;
  onErrorAction?: () => void;
}

/** Shared status/error banners positioned cleanly above AgentPromptBar. */
export function PromptStatusBanners({
  commandNotice,
  onDismissNotice,
  errorBanner,
  errorActionLabel,
  onErrorAction,
}: PromptStatusBannersProps): ReactElement | null {
  if (!commandNotice && !errorBanner) {
    return null;
  }

  return (
    <div className="mx-auto mb-2 w-full max-w-3xl space-y-1.5 px-5">
      {commandNotice && (
        <div
          role="status"
          className={cn(
            "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
            commandNotice.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive-foreground"
              : "border-border/80 bg-muted/50 text-foreground/90"
          )}
        >
          <span className="truncate">{commandNotice.text}</span>
          {onDismissNotice && (
            <button
              type="button"
              aria-label="关闭提示"
              onClick={onDismissNotice}
              className="shrink-0 rounded p-0.5 opacity-65 hover:opacity-100"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground"
        >
          <span>{errorBanner}</span>
          {errorActionLabel && onErrorAction && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onErrorAction}
              className="shrink-0"
            >
              {errorActionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
