"use client";

import type { ComponentProps, ReactElement } from "react";
import { cn } from "@/lib/utils";

export function ChatUnreadDivider({
  children,
  className,
  ...props
}: ComponentProps<"div">): ReactElement {
  return (
    <div
      data-slot="chat-unread-divider"
      className={cn("my-4 flex items-center gap-3 text-xs font-medium text-foreground", className)}
      {...props}
    >
      <span aria-hidden="true" className="h-px flex-1 bg-input" />
      {children}
      <span aria-hidden="true" className="h-px flex-1 bg-input" />
    </div>
  );
}
