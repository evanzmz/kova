import type { ComponentProps, ReactElement } from "react";
import { cn } from "@/lib/utils";

export type ChatMessageTextProps = Omit<ComponentProps<"p">, "children"> & {
  text: string;
  mentions?: readonly string[];
  highlightHandles?: readonly string[];
};

export function ChatMessageText({
  text,
  mentions = [],
  highlightHandles = [],
  className,
  ...props
}: ChatMessageTextProps): ReactElement {
  const names = new Set(mentions.map((name) => `@${name.toLowerCase()}`));
  const highlighted = new Set(highlightHandles.map((name) => `@${name.toLowerCase()}`));
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/u);
  return (
    <p
      className={cn("m-0 text-sm leading-[1.55] break-words whitespace-pre-wrap", className)}
      {...props}
    >
      {parts.map((part, index) => {
        if (index > 0 && !/(?:^|\s)$/.test(parts[index - 1] ?? "")) return part;
        const normalizedPart = part.toLowerCase();
        const mention = names.has(normalizedPart)
          ? part
          : names.has(normalizedPart.replace(/[.-]+$/, "")) ||
              highlighted.has(normalizedPart.replace(/[.-]+$/, ""))
            ? part.replace(/[.-]+$/, "")
            : part;
        const lowerMention = mention.toLowerCase();
        const isHighlighted = highlighted.has(lowerMention);
        if (!names.has(lowerMention) && !isHighlighted) return part;
        return (
          <span key={`${index}-${part}`}>
            <span
              className={
                isHighlighted
                  ? "rounded bg-amber-500/20 px-1 py-px font-semibold text-amber-800 dark:text-amber-300"
                  : "font-medium"
              }
            >
              {mention}
            </span>
            {part.slice(mention.length)}
          </span>
        );
      })}
    </p>
  );
}
