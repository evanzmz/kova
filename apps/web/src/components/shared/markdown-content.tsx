"use client";

import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import type { ComponentProps, ComponentType, ReactElement } from "react";
import { memo } from "react";
import {
  Streamdown,
  defaultComponents,
  type AnimateOptions,
  type Components,
  type ControlsConfig,
  type DefaultComponents,
  type LinkSafetyConfig,
  type PluginConfig,
  type StreamdownTranslations,
} from "streamdown";
import { cn } from "@/lib/utils";

export type MarkdownContentVariant = "chat" | "compact" | "document";

export interface MarkdownContentProps {
  content: string;
  isStreaming?: boolean;
  variant?: MarkdownContentVariant;
  className?: string;
}

const STREAMDOWN_PLUGINS: PluginConfig = {
  code,
  mermaid,
  math,
  cjk,
};

const SHIKI_THEME: [string, string] = ["github-light", "github-dark"];

const STREAMDOWN_ANIMATE_OPTIONS: AnimateOptions = {
  animation: "blurIn",
  duration: 240,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  sep: "word",
  stagger: 18,
};

const STREAMDOWN_CONTROLS: ControlsConfig = {
  code: true,
  table: true,
  mermaid: true,
  image: true,
};

const STREAMDOWN_LINK_SAFETY: LinkSafetyConfig = {
  enabled: true,
  onLinkCheck: (url) => {
    if (url.startsWith("/") || url.startsWith("#")) return true;
    if (typeof window !== "undefined" && url.startsWith(window.location.origin)) return true;
    return false;
  },
};

const STREAMDOWN_TRANSLATIONS: Partial<StreamdownTranslations> = {
  close: "关闭",
  copied: "已复制",
  copyCode: "复制代码",
  copyLink: "复制链接",
  copyTable: "复制表格",
  copyTableAsCsv: "复制为 CSV",
  copyTableAsMarkdown: "复制为 Markdown",
  copyTableAsTsv: "复制为 TSV",
  downloadDiagram: "下载图表",
  downloadDiagramAsMmd: "下载为 MMD",
  downloadDiagramAsPng: "下载为 PNG",
  downloadDiagramAsSvg: "下载为 SVG",
  downloadFile: "下载文件",
  downloadImage: "下载图片",
  downloadTable: "下载表格",
  downloadTableAsCsv: "下载为 CSV",
  downloadTableAsMarkdown: "下载为 Markdown",
  errorMermaid: "Mermaid 图表渲染失败",
  exitFullscreen: "退出全屏",
  externalLinkWarning: "你即将打开外部网站，请确认该链接安全可信。",
  imageNotAvailable: "图片暂不可用",
  mermaidAriaLabel: "Mermaid 图表",
  mermaidFormatMmd: "MMD",
  mermaidFormatPng: "PNG",
  mermaidFormatSvg: "SVG",
  openExternalLink: "打开外部链接？",
  openLink: "打开链接",
  resetView: "重置缩放与位置",
  tableFormatCsv: "CSV",
  tableFormatMarkdown: "Markdown",
  tableFormatTsv: "TSV",
  viewFullscreen: "全屏查看",
  zoomIn: "放大",
  zoomOut: "缩小",
};

function withStyledDefault<K extends keyof DefaultComponents>(
  key: K,
  extraClassName: string
): DefaultComponents[K] {
  const Base = defaultComponents[key] as ComponentType<ComponentProps<DefaultComponents[K]>>;
  function StyledMarkdownElement(props: ComponentProps<DefaultComponents[K]>): ReactElement {
    return <Base {...props} className={cn(extraClassName, props.className)} />;
  }
  StyledMarkdownElement.displayName = `Markdown(${key})`;
  return StyledMarkdownElement as DefaultComponents[K];
}

const SHARED_INLINE_CODE = withStyledDefault(
  "code",
  "bg-foreground/[0.07] px-1.5 py-0.5 text-[0.85em] text-foreground dark:bg-foreground/[0.1]"
);

const CHAT_COMPONENTS: Components = {
  h1: withStyledDefault("h1", "mt-3.5 mb-1.5 text-base font-semibold tracking-tight"),
  h2: withStyledDefault("h2", "mt-3 mb-1.5 text-[15px] font-semibold tracking-tight"),
  h3: withStyledDefault("h3", "mt-2.5 mb-1 text-sm font-semibold"),
  h4: withStyledDefault("h4", "mt-2 mb-1 text-sm font-medium"),
  h5: withStyledDefault("h5", "mt-2 mb-1 text-xs font-semibold"),
  h6: withStyledDefault("h6", "mt-2 mb-1 text-xs font-medium text-muted-foreground"),
  blockquote: withStyledDefault(
    "blockquote",
    "my-2.5 border-s-[3px] border-muted-foreground/35 ps-3 text-muted-foreground not-italic"
  ),
  hr: withStyledDefault("hr", "my-3 border-border"),
  li: withStyledDefault("li", "py-0.5"),
  inlineCode: SHARED_INLINE_CODE,
};

const COMPACT_COMPONENTS: Components = {
  ...CHAT_COMPONENTS,
  h1: withStyledDefault("h1", "mt-3 mb-1 text-[15px] font-semibold tracking-tight"),
  h2: withStyledDefault("h2", "mt-2.5 mb-1 text-sm font-semibold tracking-tight"),
  h3: withStyledDefault("h3", "mt-2 mb-1 text-[13px] font-semibold"),
};

const DOCUMENT_COMPONENTS: Components = {
  h1: withStyledDefault("h1", "mt-5 mb-2 text-xl font-semibold tracking-tight"),
  h2: withStyledDefault("h2", "mt-4 mb-2 text-lg font-semibold tracking-tight"),
  h3: withStyledDefault("h3", "mt-3.5 mb-1.5 text-base font-semibold"),
  h4: withStyledDefault("h4", "mt-3 mb-1 text-sm font-semibold"),
  blockquote: withStyledDefault(
    "blockquote",
    "my-3 border-s-[3px] border-muted-foreground/35 ps-3.5 text-muted-foreground not-italic"
  ),
  hr: withStyledDefault("hr", "my-4 border-border"),
  inlineCode: SHARED_INLINE_CODE,
};

const VARIANT_CONFIG: Record<
  MarkdownContentVariant,
  {
    className: string;
    components: Components;
    codeBlockMaxHeight: number;
    tableMaxHeight: number;
  }
> = {
  chat: {
    className:
      "min-w-0 max-w-full space-y-2.5 text-sm leading-[1.6] break-words [&_[data-streamdown=code-block]]:my-2.5 [&_[data-streamdown=mermaid-block]]:my-2.5 [&_[data-streamdown=mermaid-block]]:min-w-[240px] [&_[data-streamdown=table-wrapper]]:my-2.5 [&_[data-streamdown=table-cell]]:px-3 [&_[data-streamdown=table-cell]]:py-1.5 [&_[data-streamdown=table-header-cell]]:px-3 [&_[data-streamdown=table-header-cell]]:py-1.5",
    components: CHAT_COMPONENTS,
    codeBlockMaxHeight: 380,
    tableMaxHeight: 280,
  },
  compact: {
    className:
      "min-w-0 max-w-full space-y-2 text-[13px] leading-[1.6] break-words [&_[data-streamdown=code-block]]:my-2 [&_[data-streamdown=mermaid-block]]:my-2 [&_[data-streamdown=mermaid-block]]:min-w-[220px] [&_[data-streamdown=table-wrapper]]:my-2 [&_[data-streamdown=table-cell]]:px-2.5 [&_[data-streamdown=table-cell]]:py-1.5 [&_[data-streamdown=table-header-cell]]:px-2.5 [&_[data-streamdown=table-header-cell]]:py-1.5",
    components: COMPACT_COMPONENTS,
    codeBlockMaxHeight: 300,
    tableMaxHeight: 220,
  },
  document: {
    className:
      "min-w-0 max-w-full space-y-3.5 text-sm leading-[1.7] break-words [&_[data-streamdown=mermaid-block]]:min-w-[260px]",
    components: DOCUMENT_COMPONENTS,
    codeBlockMaxHeight: 520,
    tableMaxHeight: 400,
  },
};

export const MarkdownContent = memo(function MarkdownContent({
  content,
  isStreaming = false,
  variant = "chat",
  className,
}: MarkdownContentProps): ReactElement {
  const preset = VARIANT_CONFIG[variant];

  return (
    <Streamdown
      mode={isStreaming ? "streaming" : "static"}
      isAnimating={isStreaming}
      animated={isStreaming ? STREAMDOWN_ANIMATE_OPTIONS : false}
      plugins={STREAMDOWN_PLUGINS}
      shikiTheme={SHIKI_THEME}
      controls={STREAMDOWN_CONTROLS}
      linkSafety={STREAMDOWN_LINK_SAFETY}
      translations={STREAMDOWN_TRANSLATIONS}
      components={preset.components}
      codeBlockMaxHeight={preset.codeBlockMaxHeight}
      tableMaxHeight={preset.tableMaxHeight}
      className={cn(preset.className, isStreaming && "kova-streaming-text", className)}
    >
      {content}
    </Streamdown>
  );
});
