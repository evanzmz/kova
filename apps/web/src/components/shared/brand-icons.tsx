"use client";

import {
  Amp,
  Antigravity,
  Claude,
  ClaudeCode,
  CodeBuddy,
  Codex,
  Cursor,
  DeepSeek,
  Devin,
  Gemini,
  Github,
  GithubCopilot,
  Grok,
  Groq,
  HermesAgent,
  Huawei,
  HuaweiCloud,
  Kimi,
  Kiro,
  MCP,
  Minimax,
  Mistral,
  Moonshot,
  Muse,
  Ollama,
  OpenAI,
  OpenClaw,
  OpenCode,
  OpenRouter,
  Pi,
  Qoder,
  Qwen,
  SiliconCloud,
  Trae,
  Vllm,
  Volcengine,
  XAI,
  Zhipu,
} from "@lobehub/icons";
import { BotIcon } from "lucide-react";
import type { ReactElement } from "react";
import { cn } from "@/lib/utils";

export type BrandIconKind =
  | "antigravity"
  | "amp"
  | "deepseek"
  | "devin"
  | "claude"
  | "claude-code"
  | "codebuddy"
  | "codearts"
  | "codex"
  | "copilot"
  | "cursor"
  | "deveco"
  | "grok"
  | "hermes"
  | "kiro"
  | "muse"
  | "openai"
  | "openclaw"
  | "opencode"
  | "openrouter"
  | "gemini"
  | "zhipu"
  | "qoder"
  | "qwen"
  | "kimi"
  | "moonshot"
  | "minimax"
  | "ollama"
  | "vllm"
  | "siliconcloud"
  | "trae"
  | "volcengine"
  | "xai"
  | "groq"
  | "mistral"
  | "github"
  | "mcp"
  | "pi"
  | "generic";

export function resolveBrandFromString(input?: string | null): BrandIconKind {
  const value = (input ?? "").trim().toLowerCase();
  if (!value) return "generic";
  if (value.includes("antigravity") || value === "agy" || value.startsWith("agy-")) {
    return "antigravity";
  }
  if (value.includes("openclaw")) return "openclaw";
  if (value.includes("opencode")) return "opencode";
  if (value.includes("hermes")) return "hermes";
  if (value.includes("codebuddy")) return "codebuddy";
  if (value.includes("codearts")) return "codearts";
  if (value.includes("deveco")) return "deveco";
  if (value.includes("cursor")) return "cursor";
  if (value.includes("copilot")) return "copilot";
  if (value.includes("kiro")) return "kiro";
  if (value.includes("muse")) return "muse";
  if (value.includes("qoder")) return "qoder";
  if (value === "amp" || value.startsWith("amp-") || value.includes("ampcode")) return "amp";
  if (value.includes("trae")) return "trae";
  if (value.includes("devin")) return "devin";
  if (value.includes("deepseek") || value === "dsh" || value === "reasonix") return "deepseek";
  if (value.includes("openrouter")) return "openrouter";
  if (value.includes("claude-code") || value.includes("claudecode")) return "claude-code";
  if (value.includes("claude") || value.includes("anthropic")) return "claude";
  if (value.includes("codex")) return "codex";
  if (
    value.includes("zhipu") ||
    value.includes("bigmodel") ||
    value.includes("zcode") ||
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
  if (value.includes("minimax") || value === "mcode") return "minimax";
  if (value.includes("ollama")) return "ollama";
  if (value.includes("vllm") || value.includes("sglang")) return "vllm";
  if (value.includes("silicon")) return "siliconcloud";
  if (value.includes("volc") || value.includes("ark") || value.includes("doubao")) {
    return "volcengine";
  }
  if (value.includes("grok")) return "grok";
  if (value.includes("xai")) return "xai";
  if (value.includes("groq")) return "groq";
  if (value.includes("mistral")) return "mistral";
  if (value.includes("openai") || value.includes("gpt")) return "openai";
  if (value.includes("gemini") || value.includes("google")) return "gemini";
  if (value.includes("github")) return "github";
  if (value.includes("mcp")) return "mcp";
  if (
    value === "pi" ||
    value === "omp" ||
    value === "pi-cli" ||
    value === "cloud-harness" ||
    value.includes("oh-my-pi")
  ) {
    return "pi";
  }
  return "generic";
}

interface ProductBrandIconProps {
  brand?: BrandIconKind;
  hint?: string | null;
  className?: string;
}

/**
 * Product / AI model / CLI runtime / connector brand icons powered by @lobehub/icons,
 * falling back to Lucide BotIcon for runtimes without an upstream brand icon.
 */
export function ProductBrandIcon({ brand, hint, className }: ProductBrandIconProps): ReactElement {
  const resolved = brand ?? resolveBrandFromString(hint);
  const iconClass = cn("size-4 shrink-0", className);

  switch (resolved) {
    case "antigravity":
      return <Antigravity.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "amp":
      return <Amp.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "deepseek":
      return <DeepSeek.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "devin":
      return <Devin.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "claude":
      return <Claude.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "claude-code":
      return <ClaudeCode.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "codebuddy":
      return <CodeBuddy.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "codearts":
      return <HuaweiCloud.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "codex":
      return <Codex.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "copilot":
      return <GithubCopilot aria-hidden="true" className={iconClass} size="1em" />;
    case "cursor":
      return <Cursor aria-hidden="true" className={iconClass} size="1em" />;
    case "deveco":
      return <Huawei.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "grok":
      return <Grok aria-hidden="true" className={iconClass} size="1em" />;
    case "hermes":
      return <HermesAgent aria-hidden="true" className={iconClass} size="1em" />;
    case "kiro":
      return <Kiro.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "muse":
      return <Muse.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "openai":
      return <OpenAI aria-hidden="true" className={iconClass} size="1em" />;
    case "openclaw":
      return <OpenClaw.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "opencode":
      return <OpenCode aria-hidden="true" className={iconClass} size="1em" />;
    case "openrouter":
      return <OpenRouter aria-hidden="true" className={iconClass} size="1em" />;
    case "gemini":
      return <Gemini.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "zhipu":
      return <Zhipu.Color aria-hidden="true" className={iconClass} size="1em" />;
    case "qoder":
      return <Qoder.Color aria-hidden="true" className={iconClass} size="1em" />;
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
    case "trae":
      return <Trae.Color aria-hidden="true" className={iconClass} size="1em" />;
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
    case "pi":
      return <Pi aria-hidden="true" className={iconClass} size="1em" />;
    default:
      return <BotIcon aria-hidden="true" className={iconClass} />;
  }
}
