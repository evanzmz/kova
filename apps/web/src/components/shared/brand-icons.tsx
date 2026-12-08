"use client";

import {
  Claude,
  ClaudeCode,
  Codex,
  DeepSeek,
  Gemini,
  Github,
  Groq,
  Kimi,
  MCP,
  Minimax,
  Mistral,
  Moonshot,
  Ollama,
  OpenAI,
  OpenRouter,
  Qwen,
  SiliconCloud,
  Vllm,
  Volcengine,
  XAI,
  Zhipu,
} from "@lobehub/icons";
import { BotIcon } from "lucide-react";
import type { ReactElement } from "react";
import { cn } from "@/lib/utils";

export type BrandIconKind =
  | "deepseek"
  | "claude"
  | "claude-code"
  | "codex"
  | "openai"
  | "openrouter"
  | "gemini"
  | "zhipu"
  | "qwen"
  | "kimi"
  | "moonshot"
  | "minimax"
  | "ollama"
  | "vllm"
  | "siliconcloud"
  | "volcengine"
  | "xai"
  | "groq"
  | "mistral"
  | "github"
  | "mcp"
  | "pi";

export function resolveBrandFromString(input?: string | null): BrandIconKind {
  const value = (input ?? "").toLowerCase();
  if (value.includes("deepseek")) return "deepseek";
  if (value.includes("openrouter")) return "openrouter";
  if (value.includes("claude-code") || value.includes("claudecode")) return "claude-code";
  if (value.includes("claude") || value.includes("anthropic")) return "claude";
  if (value.includes("codex")) return "codex";
  if (
    value.includes("zhipu") ||
    value.includes("bigmodel") ||
    value === "zai" ||
    value.startsWith("zai-")
  ) {
    return "zhipu";
  }
  if (value.includes("qwen") || value.includes("dashscope") || value.includes("alibaba")) {
    return "qwen";
  }
  if (value.includes("kimi")) return "kimi";
  if (value.includes("moonshot")) return "moonshot";
  if (value.includes("minimax")) return "minimax";
  if (value.includes("ollama")) return "ollama";
  if (value.includes("vllm") || value.includes("sglang")) return "vllm";
  if (value.includes("silicon")) return "siliconcloud";
  if (value.includes("volc") || value.includes("ark") || value.includes("doubao")) {
    return "volcengine";
  }
  if (value.includes("xai") || value.includes("grok")) return "xai";
  if (value.includes("groq")) return "groq";
  if (value.includes("mistral")) return "mistral";
  if (value.includes("openai") || value.includes("gpt")) return "openai";
  if (value.includes("gemini") || value.includes("google")) return "gemini";
  if (value.includes("github")) return "github";
  if (value.includes("mcp")) return "mcp";
  return "pi";
}

interface ProductBrandIconProps {
  brand?: BrandIconKind;
  hint?: string | null;
  className?: string;
}

/**
 * Product / AI model / connector brand icons powered by @lobehub/icons,
 * falling back to Lucide BotIcon for generic Pi agents.
 */
export function ProductBrandIcon({ brand, hint, className }: ProductBrandIconProps): ReactElement {
  const resolved = brand ?? resolveBrandFromString(hint);
  const iconClass = cn("size-4 shrink-0", className);

  switch (resolved) {
    case "deepseek":
      return <DeepSeek.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "claude":
      return <Claude.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "claude-code":
      return <ClaudeCode.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "codex":
      return <Codex.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "openai":
      return <OpenAI aria-hidden="true" className={iconClass} size="1em" />;
    case "openrouter":
      return <OpenRouter aria-hidden="true" className={iconClass} size="1em" />;
    case "gemini":
      return <Gemini.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "zhipu":
      return <Zhipu.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "qwen":
      return <Qwen.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "kimi":
      return <Kimi.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "moonshot":
      return <Moonshot aria-hidden="true" className={iconClass} size="1em" />;
    case "minimax":
      return <Minimax.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "ollama":
      return <Ollama aria-hidden="true" className={iconClass} size="1em" />;
    case "vllm":
      return <Vllm.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "siliconcloud":
      return <SiliconCloud.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "volcengine":
      return <Volcengine.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "xai":
      return <XAI aria-hidden="true" className={iconClass} size="1em" />;
    case "groq":
      return <Groq aria-hidden="true" className={iconClass} size="1em" />;
    case "mistral":
      return <Mistral.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "github":
      return <Github aria-hidden="true" className={iconClass} size="1em" />;
    case "mcp":
      return <MCP aria-hidden="true" className={iconClass} size="1em" />;
    default:
      return <BotIcon aria-hidden="true" className={iconClass} />;
  }
}
