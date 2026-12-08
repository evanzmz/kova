"use client";

import { CheckIcon, CopyIcon, ExternalLinkIcon, GlobeIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface CitedSource {
  title: string;
  url: string;
  domain: string;
}

export interface ChatResponseActionsProps {
  content: string;
  /** Optional extra quiet actions rendered inline after copy & sources. */
  extraActions?: ReactNode;
  className?: string;
}

const SOURCE_BADGE_TONES = [
  "bg-sky-500/15 text-sky-700 dark:bg-sky-400/20 dark:text-sky-300",
  "bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300",
  "bg-emerald-500/15 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-300",
  "bg-violet-500/15 text-violet-700 dark:bg-violet-400/20 dark:text-violet-300",
  "bg-rose-500/15 text-rose-700 dark:bg-rose-400/20 dark:text-rose-300",
] as const;

function pickDomainTone(domain: string): string {
  let hash = 0;
  for (let i = 0; i < domain.length; i += 1) {
    hash = (hash * 31 + domain.charCodeAt(i)) >>> 0;
  }
  return SOURCE_BADGE_TONES[hash % SOURCE_BADGE_TONES.length];
}

function extractCitedSources(markdown: string): CitedSource[] {
  const results: CitedSource[] = [];
  const seenUrls = new Set<string>();
  const linkRegex = /\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]+)\)/g;

  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(markdown)) !== null) {
    const rawTitle = match[1]?.trim() ?? "";
    const rawUrl = match[2]?.trim() ?? "";
    if (!rawUrl || seenUrls.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      const domain = parsed.hostname.replace(/^www\./, "");
      if (!domain) continue;
      seenUrls.add(rawUrl);
      results.push({
        title: rawTitle || domain,
        url: rawUrl,
        domain,
      });
    } catch {
      // Ignore malformed URLs
    }
    if (results.length >= 12) break;
  }

  return results;
}

/**
 * Quiet inline response footer inspired by Beautiful UI's Streaming Text:
 * compact copy action + overlapping domain badges & smooth grid-animated sources drawer.
 */
export function ChatResponseActions({
  content,
  extraActions,
  className,
}: ChatResponseActionsProps): ReactElement | null {
  const [copied, setCopied] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sources = useMemo(() => extractCitedSources(content), [content]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!content.trim()) return null;

  const handleCopy = (): void => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className={cn("pt-0.5", className)}>
      <div className="flex flex-wrap items-center gap-0.5">
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? "已复制回复" : "复制回复"}
          title={copied ? "已复制" : "复制回复"}
          className={cn(
            "inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground",
            copied && "text-emerald-600 dark:text-emerald-400"
          )}
        >
          {copied ? (
            <CheckIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <CopyIcon aria-hidden="true" className="size-3.5" />
          )}
        </button>

        {sources.length > 0 && (
          <button
            type="button"
            aria-expanded={sourcesOpen}
            onClick={() => setSourcesOpen((prev) => !prev)}
            className={cn(
              "ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground",
              sourcesOpen && "bg-muted/65 text-foreground"
            )}
          >
            <span className="flex -space-x-1" aria-hidden="true">
              {sources.slice(0, 3).map((src) => (
                <span
                  key={src.url}
                  className={cn(
                    "inline-flex size-3.5 items-center justify-center rounded-full text-[8px] font-semibold uppercase ring-[1.5px] ring-background",
                    pickDomainTone(src.domain)
                  )}
                >
                  {src.domain.slice(0, 1)}
                </span>
              ))}
            </span>
            <span className="tabular-nums">{sources.length} 个来源</span>
          </button>
        )}

        {extraActions}
      </div>

      {sources.length > 0 && (
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]",
            sourcesOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
        >
          <div className="overflow-hidden">
            <div className="mt-1.5 flex max-w-md flex-col gap-0.5 rounded-[10px] border border-border/60 bg-muted/35 p-1">
              {sources.map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group/src flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px] transition-colors hover:bg-background/80"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px]",
                      pickDomainTone(src.domain)
                    )}
                  >
                    <GlobeIcon className="size-2.5" />
                  </span>
                  <span className="kova-animated-underline min-w-0 truncate font-medium text-foreground/90">
                    {src.title}
                  </span>
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                    <span>{src.domain}</span>
                    <ExternalLinkIcon aria-hidden="true" className="size-2.5 opacity-60" />
                  </span>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
