"use client";

import { BrainIcon, CheckIcon, ChevronDownIcon, CopyIcon, SparklesIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export interface ChatThinkingBlockProps {
  thinking?: string | null;
  isStreaming?: boolean;
  hasAnswer?: boolean;
  className?: string;
}

const THINKING_DOT_KEYS = ["dot-1", "dot-2", "dot-3"] as const;

function formatThinkingMeta(text: string): string {
  const lines = text.split("\n").filter((line) => line.trim().length > 0).length;
  const chars = text.length;
  if (lines > 1) {
    return `${lines} 行 · ${chars} 字`;
  }
  return `${chars} 字`;
}

function ThinkingDots(): ReactElement {
  const shouldReduceMotion = useReducedMotion();

  return (
    <span aria-hidden="true" className="inline-flex items-center gap-0.5">
      {THINKING_DOT_KEYS.map((key, index) => (
        <motion.span
          key={key}
          className="size-1 rounded-full bg-violet-500/80 dark:bg-violet-300/85"
          animate={
            shouldReduceMotion
              ? undefined
              : {
                  opacity: [0.35, 1, 0.35],
                  scale: [0.85, 1.2, 0.85],
                }
          }
          transition={
            shouldReduceMotion
              ? undefined
              : {
                  duration: 1.15,
                  repeat: Infinity,
                  delay: index * 0.16,
                  ease: [0.22, 1, 0.36, 1],
                }
          }
        />
      ))}
    </span>
  );
}

export function ChatThinkingBlock({
  thinking,
  isStreaming = false,
  hasAnswer = false,
  className,
}: ChatThinkingBlockProps): ReactElement | null {
  const trimmed = thinking?.trim() ?? "";
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReduceMotion = useReducedMotion();

  const isActivelyThinking = isStreaming && !hasAnswer;
  const isOpen = userOpen !== null ? userOpen : isActivelyThinking;

  useEffect(() => {
    if (!isActivelyThinking || !isOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [trimmed, isActivelyThinking, isOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!trimmed) return null;

  const handleCopy = (): void => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(trimmed).then(() => {
      setCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1500);
    });
  };

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "group/thinking relative rounded-xl p-px transition-shadow duration-300",
        isActivelyThinking
          ? "bg-gradient-to-r from-violet-500/35 via-indigo-400/25 to-cyan-400/30 shadow-[0_2px_12px_-4px_rgba(124,58,237,0.22)]"
          : "bg-gradient-to-r from-violet-500/18 via-border/80 to-indigo-500/15",
        className
      )}
    >
      <Collapsible
        open={isOpen}
        onOpenChange={(nextOpen) => setUserOpen(nextOpen)}
        className={cn(
          "overflow-hidden rounded-[11px] backdrop-blur-xs transition-colors",
          isActivelyThinking
            ? "bg-gradient-to-br from-violet-500/[0.06] via-background/95 to-cyan-500/[0.04]"
            : "bg-gradient-to-br from-violet-500/[0.03] via-background/92 to-background/95"
        )}
      >
        <CollapsibleTrigger
          className={cn(
            "flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors select-none",
            "hover:bg-violet-500/[0.05] focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "relative flex size-5.5 shrink-0 items-center justify-center rounded-md ring-1 transition-colors",
                isActivelyThinking
                  ? "bg-violet-500/15 text-violet-600 ring-violet-500/30 dark:bg-violet-400/15 dark:text-violet-300 dark:ring-violet-400/30"
                  : "bg-violet-500/10 text-violet-600/85 ring-violet-500/20 dark:bg-violet-400/10 dark:text-violet-300/90 dark:ring-violet-400/20"
              )}
            >
              {isActivelyThinking && !shouldReduceMotion && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 animate-ping rounded-md bg-violet-500/25 motion-reduce:hidden"
                />
              )}
              {isActivelyThinking ? (
                <BrainIcon aria-hidden="true" className="relative size-3.5" />
              ) : (
                <SparklesIcon aria-hidden="true" className="relative size-3" />
              )}
            </span>

            {isActivelyThinking ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    "truncate font-medium",
                    "bg-gradient-to-r from-violet-600 via-cyan-500 to-violet-600 bg-[length:200%_100%] bg-clip-text text-transparent",
                    "dark:from-violet-300 dark:via-cyan-200 dark:to-violet-300",
                    "motion-safe:animate-thinking-shimmer"
                  )}
                >
                  正在深度思考
                </span>
                <ThinkingDots />
              </span>
            ) : (
              <span className="truncate font-medium text-foreground/80">思考过程</span>
            )}

            <span className="shrink-0 rounded-full bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground/80 tabular-nums">
              {formatThinkingMeta(trimmed)}
            </span>
          </span>

          <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground/70">
            <span className="hidden transition-opacity group-hover/thinking:inline sm:inline sm:opacity-0 sm:group-hover/thinking:opacity-100">
              {isOpen ? "收起" : "展开"}
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 transition-transform duration-200",
                isOpen ? "rotate-180 text-violet-500 dark:text-violet-300" : "rotate-0"
              )}
            />
          </span>
        </CollapsibleTrigger>

        <CollapsiblePanel>
          <div className="relative border-t border-violet-500/12 bg-background/55 dark:bg-black/20">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="复制思考过程"
              title={copied ? "已复制" : "复制思考过程"}
              className={cn(
                "absolute top-2 right-2 z-10 inline-flex size-6 items-center justify-center rounded-md border border-border/60 bg-background/90 text-muted-foreground shadow-xs transition-all",
                "opacity-0 group-hover/thinking:opacity-100 hover:border-violet-500/30 hover:text-foreground focus-visible:opacity-100",
                copied && "border-emerald-500/30 text-emerald-600 opacity-100 dark:text-emerald-400"
              )}
            >
              {copied ? (
                <CheckIcon aria-hidden="true" className="size-3" />
              ) : (
                <CopyIcon aria-hidden="true" className="size-3" />
              )}
            </button>

            <div ref={scrollRef} className="max-h-68 overflow-y-auto px-3 py-2.5 pr-9">
              <div className="relative pl-3">
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 bottom-0.5 left-0 w-0.5 rounded-full bg-gradient-to-b from-violet-500/65 via-indigo-400/40 to-cyan-400/15"
                />
                <div className="text-[12px] leading-[1.65] tracking-[0.005em] break-words whitespace-pre-wrap text-muted-foreground">
                  {trimmed}
                  {isActivelyThinking && (
                    <span
                      aria-hidden="true"
                      className="ml-1 inline-block h-3.5 w-1.5 translate-y-0.5 rounded-[1px] bg-violet-500/80 motion-safe:animate-caret-blink dark:bg-violet-300/85"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </motion.div>
  );
}
