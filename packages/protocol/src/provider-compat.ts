import type { ThinkingLevel } from "./execution.js";
import type {
  ModelDefinitionItem,
  ProviderApiProtocol,
  ProviderPresetKey,
  ProviderTestDiagnostic,
} from "./providers.js";

/**
 * Ported & adapted from `earendil-works/pi` (`packages/ai/src/providers/compat-schema.ts`,
 * `packages/ai/src/api/openai-completions.ts`, and `packages/coding-agent/src/core/provider-composer.ts`).
 */

export type ModelInputModality = "text" | "image";

export type ThinkingFormat =
  | "openai"
  | "openrouter"
  | "deepseek"
  | "zai"
  | "qwen"
  | "qwen-chat-template"
  | "chat-template"
  | "baseten"
  | "together"
  | "string-thinking";

export type ThinkingTokenBudgetField =
  "thinking_token_budget" | "thinking_budget" | "thinking_budget_tokens";

export type MaxTokensField = "max_completion_tokens" | "max_tokens";

export type SessionAffinityFormat = "openai" | "openai-nosession" | "openrouter";

export type PromptCacheKeyMode = "auto" | "enabled" | "disabled";

export type SupportsTemperatureOption = boolean | "effort-none";

/**
 * Mirrors Pi's `ThinkingLevelMap`:
 * - A string maps that Pi thinking level to the provider value sent on the wire.
 * - `null` hides the level from the UI and omits/forbids sending it.
 * - Omitted keys use the provider default for `off` through `high`; `xhigh` and `max` are opt-in.
 */
export type ThinkingLevelMap = Partial<Record<ThinkingLevel, string | null>>;

export type ChatTemplateKwargValue =
  | string
  | number
  | boolean
  | null
  | {
      $var: "thinking.enabled" | "thinking.effort" | "thinking.budget";
      omitWhenOff?: boolean;
    };

export interface OpenRouterRoutingConfig {
  allow_fallbacks?: boolean;
  require_parameters?: boolean;
  data_collection?: "allow" | "deny";
  zdr?: boolean;
  enforce_distillable_text?: boolean;
  order?: string[];
  only?: string[];
  ignore?: string[];
  quantizations?: string[];
  sort?: string | { by?: string; partition?: string | null };
  max_price?: {
    prompt?: number | string;
    completion?: number | string;
    image?: number | string;
    audio?: number | string;
    request?: number | string;
  };
  [key: string]: unknown;
}

export interface VercelGatewayRoutingConfig {
  only?: string[];
  order?: string[];
  [key: string]: unknown;
}

/**
 * Unified superset of Pi's `ProviderCompat` (`models.json` provider-level & model-level `compat`).
 * Preserves unknown keys (`additionalProperties: true`) so expert users can forward any Pi field.
 */
export interface ProviderCompatConfig {
  // --- OpenAI Chat Completions ---
  supportsStore?: boolean;
  supportsDeveloperRole?: boolean;
  supportsReasoningEffort?: boolean;
  supportsUsageInStreaming?: boolean;
  supportsFinishReason?: boolean;
  maxTokensField?: MaxTokensField;
  requiresToolResultName?: boolean;
  requiresAssistantAfterToolResult?: boolean;
  requiresNonNullAssistantContent?: boolean;
  requiresToolsWithToolHistory?: boolean;
  requiresThinkingAsText?: boolean;
  requiresReasoningContentOnAssistantMessages?: boolean;
  thinkingFormat?: ThinkingFormat;
  thinkingTokenBudgetField?: ThinkingTokenBudgetField;
  supportsThinkingTokenBudget?: boolean;
  chatTemplateKwargs?: Record<string, ChatTemplateKwargValue>;
  chatTemplateArgs?: Record<string, ChatTemplateKwargValue>;
  zaiToolStream?: boolean;
  openRouterRouting?: OpenRouterRoutingConfig;
  vercelGatewayRouting?: VercelGatewayRoutingConfig;
  supportsStrictMode?: boolean;
  supportsOpenAIGrammarTools?: boolean;
  supportsMidConvoSystemMessages?: boolean;
  supportsMidConvoToolAdditions?: boolean;
  cacheControlFormat?: "anthropic";
  sendSessionAffinityHeaders?: boolean;
  sessionAffinityFormat?: SessionAffinityFormat;
  promptCacheKeyMode?: PromptCacheKeyMode;
  supportsLongCacheRetention?: boolean;
  supportsTemperature?: SupportsTemperatureOption;
  vllmPriority?: number;

  // --- OpenAI Responses ---
  supportsMaxOutputTokens?: boolean;
  supportsAdditionalTools?: boolean;
  supportsToolSearch?: boolean;
  supportsExplicitPromptCacheMode?: boolean;
  supportsMidConvoEffort?: boolean;

  // --- Anthropic Messages ---
  forceAdaptiveThinking?: boolean;
  supportsCacheControlOnTools?: boolean;
  supportsEagerToolInputStreaming?: boolean;
  allowEmptySignature?: boolean;
  supportsStrictTools?: boolean;
  supportsMidConvoToolChanges?: boolean;
  supportsMessageThreads?: boolean;

  // Forward-compatible extension keys for Pi models.json
  [key: string]: unknown;
}

export type CompatProfileKey =
  | "auto"
  | "openai-official"
  | "openai-proxy"
  | "deepseek"
  | "zai"
  | "qwen"
  | "moonshot"
  | "openrouter"
  | "vllm"
  | "ollama"
  | "minimax-anthropic"
  | "anthropic-proxy"
  | "groq"
  | "custom";

export interface CompatProfileTemplate {
  key: CompatProfileKey;
  label: string;
  description: string;
  apis: readonly ProviderApiProtocol[];
  compat: ProviderCompatConfig;
}

export const THINKING_FORMAT_OPTIONS: readonly {
  value: ThinkingFormat;
  label: string;
  description: string;
}[] = [
  {
    value: "openai",
    label: "OpenAI (reasoning_effort)",
    description: "顶层 reasoning_effort 参数",
  },
  {
    value: "deepseek",
    label: "DeepSeek (thinking.type)",
    description: "thinking: { type: enabled/disabled } + reasoning_effort",
  },
  {
    value: "zai",
    label: "智谱 Z.AI (thinking + clear_thinking)",
    description: "thinking: { type, clear_thinking: false }",
  },
  {
    value: "qwen",
    label: "通义 Qwen (enable_thinking)",
    description: "顶层 enable_thinking 布尔开关",
  },
  {
    value: "qwen-chat-template",
    label: "Qwen Chat Template (vLLM / SGLang)",
    description: "chat_template_kwargs: { enable_thinking, preserve_thinking }",
  },
  {
    value: "openrouter",
    label: "OpenRouter (reasoning.effort)",
    description: "嵌套 reasoning: { effort } 对象",
  },
  {
    value: "together",
    label: "Together (reasoning.enabled)",
    description: "嵌套 reasoning: { enabled }",
  },
  {
    value: "chat-template",
    label: "自定义 chat_template_kwargs",
    description: "通过 chatTemplateKwargs 传入 $var 变量",
  },
  {
    value: "baseten",
    label: "Baseten (chat_template_args)",
    description: "通过 chatTemplateArgs 传参",
  },
  {
    value: "string-thinking",
    label: "String Thinking",
    description: "顶层 thinking 字符串参数",
  },
] as const;

export const THINKING_TOKEN_BUDGET_FIELD_OPTIONS: readonly {
  value: ThinkingTokenBudgetField;
  label: string;
  description: string;
}[] = [
  {
    value: "thinking_token_budget",
    label: "thinking_token_budget (vLLM)",
    description: "vLLM 推理 token 上限字段",
  },
  {
    value: "thinking_budget",
    label: "thinking_budget (Qwen / SGLang)",
    description: "通义百炼 / SGLang 字段",
  },
  {
    value: "thinking_budget_tokens",
    label: "thinking_budget_tokens (llama.cpp)",
    description: "llama.cpp 推理预算字段",
  },
] as const;

/**
 * Curated compatibility profiles extracted from `earendil-works/pi/packages/ai/catalog/providers/*`.
 */
export const COMPAT_PROFILE_PRESETS: readonly CompatProfileTemplate[] = [
  {
    key: "auto",
    label: "自动探测（跟随 Pi）",
    description: "不写显式覆盖，由 Pi 根据 Provider ID 与 Base URL 自动推导兼容参数",
    apis: ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"],
    compat: {},
  },
  {
    key: "openai-official",
    label: "OpenAI 官方标准",
    description: "支持 developer 角色、max_completion_tokens、strict 工具与长缓存",
    apis: ["openai-completions", "openai-responses"],
    compat: {
      supportsDeveloperRole: true,
      maxTokensField: "max_completion_tokens",
      supportsStrictMode: true,
    },
  },
  {
    key: "openai-proxy",
    label: "通用 OpenAI 中转站（OneAPI / NewAPI / LiteLLM）",
    description: "关闭 developer 角色、store 与 strict 工具，改用 max_tokens，最大化兼容第三方网关",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
    },
  },
  {
    key: "deepseek",
    label: "DeepSeek 协议",
    description: "使用 thinking.type、max_tokens，并在多轮工具调用时回放 reasoning_content",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      requiresReasoningContentOnAssistantMessages: true,
      thinkingFormat: "deepseek",
      supportsStrictMode: true,
    },
  },
  {
    key: "zai",
    label: "智谱 Z.AI / GLM",
    description: "使用 zai 思考格式与 tool_stream，禁用 store 与 reasoning_effort",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "zai",
      zaiToolStream: true,
      supportsStrictMode: true,
    },
  },
  {
    key: "qwen",
    label: "阿里云百炼 / 通义 Qwen",
    description: "使用 enable_thinking + thinking_budget，关闭 store 与 developer 角色",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "qwen",
      thinkingTokenBudgetField: "thinking_budget",
      supportsStrictMode: true,
    },
  },
  {
    key: "moonshot",
    label: "月之暗面 Kimi / Moonshot",
    description: "使用 max_tokens，禁用 store 与 reasoning_effort，多轮回放 reasoning_content",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      requiresReasoningContentOnAssistantMessages: true,
    },
  },
  {
    key: "openrouter",
    label: "OpenRouter 聚合网关",
    description: "使用 openrouter 嵌套 reasoning.effort、strict 工具与会话亲和请求头",
    apis: ["openai-completions"],
    compat: {
      thinkingFormat: "openrouter",
      supportsStrictMode: true,
      sendSessionAffinityHeaders: true,
      sessionAffinityFormat: "openrouter",
    },
  },
  {
    key: "vllm",
    label: "vLLM / SGLang 私有部署",
    description: "使用 chat_template_kwargs 与 thinking_token_budget，关闭 developer / store",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "qwen-chat-template",
      thinkingTokenBudgetField: "thinking_token_budget",
      supportsStrictMode: false,
    },
  },
  {
    key: "ollama",
    label: "Ollama 本地部署",
    description: "保守 OpenAI 兼容配置：关闭 store / developer / reasoning_effort / strict",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
    },
  },
  {
    key: "groq",
    label: "Groq 推理加速",
    description: "关闭工具 strict 校验与 developer 角色，避免可选参数触发 400",
    apis: ["openai-completions"],
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsStrictMode: false,
    },
  },
  {
    key: "minimax-anthropic",
    label: "MiniMax (Anthropic 兼容)",
    description: "强制启用 adaptive thinking (thinking.type: adaptive + output_config.effort)",
    apis: ["anthropic-messages"],
    compat: {
      forceAdaptiveThinking: true,
    },
  },
  {
    key: "anthropic-proxy",
    label: "第三方 Anthropic 兼容代理",
    description: "关闭工具级 cache_control、长缓存与细粒度流式工具 Beta 头，提高代理兼容性",
    apis: ["anthropic-messages"],
    compat: {
      supportsCacheControlOnTools: false,
      supportsLongCacheRetention: false,
      supportsEagerToolInputStreaming: false,
    },
  },
] as const;

export function getCompatProfileTemplate(key?: CompatProfileKey | null): CompatProfileTemplate {
  return COMPAT_PROFILE_PRESETS.find((item) => item.key === key) ?? COMPAT_PROFILE_PRESETS[0];
}

export interface ResolvedOpenAICompletionsCompat {
  supportsStore: boolean;
  supportsDeveloperRole: boolean;
  supportsReasoningEffort: boolean;
  supportsUsageInStreaming: boolean;
  supportsFinishReason: boolean;
  maxTokensField: MaxTokensField;
  requiresToolResultName: boolean;
  requiresAssistantAfterToolResult: boolean;
  requiresNonNullAssistantContent: boolean;
  requiresToolsWithToolHistory: boolean;
  requiresThinkingAsText: boolean;
  requiresReasoningContentOnAssistantMessages: boolean;
  thinkingFormat: ThinkingFormat;
  zaiToolStream: boolean;
  supportsThinkingTokenBudget: boolean;
  thinkingTokenBudgetField?: ThinkingTokenBudgetField;
  supportsStrictMode: boolean;
  cacheControlFormat?: "anthropic";
  sendSessionAffinityHeaders: boolean;
  sessionAffinityFormat: SessionAffinityFormat;
  supportsLongCacheRetention: boolean;
  supportsTemperature: SupportsTemperatureOption;
}

/**
 * Direct port of Pi's `detectCompat()` (`packages/ai/src/api/openai-completions.ts`),
 * extended with DashScope/Qwen, Xiaomi MiMo, and Ollama localhost URL hints.
 */
export function detectOpenAICompletionsCompat(input: {
  providerKey?: string;
  baseUrl?: string;
  modelId?: string;
}): ResolvedOpenAICompletionsCompat {
  const provider = (input.providerKey ?? "").toLowerCase();
  const baseUrl = (input.baseUrl ?? "").toLowerCase();
  const modelId = (input.modelId ?? "").toLowerCase();

  const isZai =
    provider === "zai" ||
    provider === "zai-coding-cn" ||
    baseUrl.includes("api.z.ai") ||
    baseUrl.includes("open.bigmodel.cn");
  const isTogether =
    provider === "together" ||
    baseUrl.includes("api.together.ai") ||
    baseUrl.includes("api.together.xyz");
  const isMoonshot =
    provider === "moonshotai" ||
    provider === "moonshotai-cn" ||
    provider === "moonshot" ||
    baseUrl.includes("api.moonshot.") ||
    baseUrl.includes("api.kimi.com");
  const isOpenRouter = provider === "openrouter" || baseUrl.includes("openrouter.ai");
  const isCloudflareWorkersAI =
    provider === "cloudflare-workers-ai" || baseUrl.includes("api.cloudflare.com");
  const isCloudflareAiGateway =
    provider === "cloudflare-ai-gateway" || baseUrl.includes("gateway.ai.cloudflare.com");
  const isNvidia = provider === "nvidia" || baseUrl.includes("integrate.api.nvidia.com");
  const isAntLing = provider === "ant-ling" || baseUrl.includes("api.ant-ling.com");
  const isCerebras = provider === "cerebras" || baseUrl.includes("cerebras.ai");
  const isDeepSeek = provider === "deepseek" || baseUrl.includes("deepseek.com");
  const isQwen =
    provider === "qwen" ||
    provider.startsWith("qwen-") ||
    baseUrl.includes("dashscope.aliyuncs.com") ||
    baseUrl.includes("qwencloudapi.com") ||
    baseUrl.includes("qianwenaiapi.com");
  const isOllama = provider === "ollama" || baseUrl.includes(":11434");
  const isGrok = provider === "xai" || baseUrl.includes("api.x.ai");
  const isOpenAI = provider === "openai" || baseUrl.includes("api.openai.com");

  const isNonStandard =
    isNvidia ||
    isCerebras ||
    isGrok ||
    isTogether ||
    baseUrl.includes("chutes.ai") ||
    isDeepSeek ||
    isZai ||
    isMoonshot ||
    isQwen ||
    isOllama ||
    provider === "opencode" ||
    baseUrl.includes("opencode.ai") ||
    isCloudflareWorkersAI ||
    isCloudflareAiGateway ||
    isAntLing;

  const useMaxTokens =
    baseUrl.includes("chutes.ai") ||
    isDeepSeek ||
    isMoonshot ||
    isCloudflareAiGateway ||
    isTogether ||
    isNvidia ||
    isAntLing ||
    isZai ||
    isQwen ||
    isOllama;

  const cacheControlFormat =
    isOpenRouter && modelId.startsWith("anthropic/") ? "anthropic" : undefined;

  return {
    supportsStore: !isNonStandard,
    supportsDeveloperRole: isOpenAI,
    supportsReasoningEffort:
      !isGrok &&
      !isZai &&
      !isMoonshot &&
      !isTogether &&
      !isCloudflareAiGateway &&
      !isNvidia &&
      !isAntLing &&
      !isOllama,
    supportsUsageInStreaming: true,
    supportsFinishReason: true,
    maxTokensField: useMaxTokens ? "max_tokens" : "max_completion_tokens",
    requiresToolResultName: false,
    requiresAssistantAfterToolResult: false,
    requiresNonNullAssistantContent: false,
    requiresToolsWithToolHistory: false,
    requiresThinkingAsText: false,
    requiresReasoningContentOnAssistantMessages: isDeepSeek || isMoonshot,
    thinkingFormat:
      isDeepSeek || isAntLing
        ? "deepseek"
        : isZai
          ? "zai"
          : isQwen
            ? "qwen"
            : isTogether
              ? "together"
              : isOpenRouter
                ? "openrouter"
                : "openai",
    zaiToolStream: isZai,
    supportsThinkingTokenBudget: false,
    thinkingTokenBudgetField: isQwen ? "thinking_budget" : undefined,
    supportsStrictMode: false,
    cacheControlFormat,
    sendSessionAffinityHeaders: isOpenRouter,
    sessionAffinityFormat: isOpenRouter ? "openrouter" : "openai",
    supportsLongCacheRetention: !(
      isTogether ||
      isCloudflareWorkersAI ||
      isCloudflareAiGateway ||
      isNvidia ||
      isAntLing ||
      isOllama
    ),
    supportsTemperature: true,
  };
}

const NESTED_COMPAT_OBJECT_KEYS = [
  "openRouterRouting",
  "vercelGatewayRouting",
  "chatTemplateKwargs",
  "chatTemplateArgs",
] as const;

const EFFORT_NONE_TEMPERATURE_APIS = new Set<ProviderApiProtocol>([
  "openai-completions",
  "openai-responses",
]);

/**
 * Strips `undefined` values and empty nested objects so persisted / synced `compat` stays clean.
 */
export function pruneEmptyCompat(
  compat?: ProviderCompatConfig | null
): ProviderCompatConfig | undefined {
  if (!compat || typeof compat !== "object" || Array.isArray(compat)) {
    return undefined;
  }
  const result: ProviderCompatConfig = {};
  for (const [key, value] of Object.entries(compat)) {
    if (value === undefined) continue;
    if (
      (NESTED_COMPAT_OBJECT_KEYS as readonly string[]).includes(key) &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      const cleanedNested: Record<string, unknown> = {};
      for (const [nk, nv] of Object.entries(value as Record<string, unknown>)) {
        if (nv !== undefined) cleanedNested[nk] = nv;
      }
      if (Object.keys(cleanedNested).length > 0) {
        result[key] = cleanedNested;
      }
      continue;
    }
    result[key] = value;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Ported from Pi's `mergeCompat()` (`packages/coding-agent/src/core/provider-composer.ts`).
 * Shallow-merges top-level compat flags and deep-merges nested routing / chat_template maps,
 * normalizing `supportsTemperature: "effort-none"` for non-OpenAI protocols.
 */
export function mergeProviderCompat(
  api: ProviderApiProtocol,
  base?: ProviderCompatConfig | null,
  override?: ProviderCompatConfig | null
): ProviderCompatConfig | undefined {
  const cleanBase = pruneEmptyCompat(base);
  const cleanOverride = pruneEmptyCompat(override);
  if (!cleanBase && !cleanOverride) return undefined;

  const merged: ProviderCompatConfig = {
    ...(cleanBase ?? {}),
    ...(cleanOverride ?? {}),
  };

  const mergedRecord = merged as Record<string, unknown>;
  for (const key of NESTED_COMPAT_OBJECT_KEYS) {
    const baseVal = cleanBase?.[key];
    const overrideVal = cleanOverride?.[key];
    if (
      (typeof baseVal === "object" && baseVal !== null) ||
      (typeof overrideVal === "object" && overrideVal !== null)
    ) {
      mergedRecord[key] = {
        ...((baseVal as Record<string, unknown> | undefined) ?? {}),
        ...((overrideVal as Record<string, unknown> | undefined) ?? {}),
      };
    }
  }

  if (merged.supportsTemperature === "effort-none" && !EFFORT_NONE_TEMPERATURE_APIS.has(api)) {
    merged.supportsTemperature = false;
  }

  return pruneEmptyCompat(merged);
}

export function countConfiguredCompatKeys(compat?: ProviderCompatConfig | null): number {
  const cleaned = pruneEmptyCompat(compat);
  return cleaned ? Object.keys(cleaned).length : 0;
}

/**
 * Sanitizes custom headers dictionary by trimming keys and omitting blanks.
 */
export function sanitizeHeadersMap(
  headers?: Record<string, string> | null
): Record<string, string> | undefined {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    const k = rawKey.trim();
    const v = typeof rawVal === "string" ? rawVal.trim() : "";
    if (!k || !v) continue;
    out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Sanitizes a `thinkingLevelMap` to keep only valid Pi ThinkingLevel entries (`string | null`).
 */
export function sanitizeThinkingLevelMap(
  raw?: ThinkingLevelMap | null
): ThinkingLevelMap | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const allowed: readonly ThinkingLevel[] = [
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ];
  const out: ThinkingLevelMap = {};
  for (const level of allowed) {
    const value = raw[level];
    if (value === null) {
      out[level] = null;
    } else if (typeof value === "string" && value.trim()) {
      out[level] = value.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Resolves the ordered list of Pi `ThinkingLevel` values supported by a model,
 * strictly following Pi's `ThinkingLevelMap` rules:
 * - Omitted levels default to enabled for `off`, `low`, `medium`, `high`
 * - Mapped `null` hides that level (e.g. `off: null` for always-thinking models)
 * - `minimal`, `xhigh`, `max` are offered when mapped to a string (with backwards compatibility
 *   for legacy `thinkingMode: "effort"` models that have no explicit `thinkingLevelMap`).
 */
export function resolveAvailableThinkingLevels(
  model?: Pick<ModelDefinitionItem, "reasoning" | "thinkingMode" | "thinkingLevelMap"> | null
): ThinkingLevel[] {
  if (!model) return [];
  const mode =
    model.thinkingMode === "none" ||
    model.thinkingMode === "toggle" ||
    model.thinkingMode === "effort"
      ? model.thinkingMode
      : model.reasoning
        ? "effort"
        : "none";

  if (mode === "none") return [];

  const map = sanitizeThinkingLevelMap(model.thinkingLevelMap);
  if (!map) {
    if (mode === "toggle") {
      return ["off", "medium"];
    }
    return ["off", "low", "medium", "high", "xhigh"];
  }

  const levels: ThinkingLevel[] = [];
  if (map.off !== null) levels.push("off");
  if (typeof map.minimal === "string") levels.push("minimal");
  if (map.low !== null) levels.push("low");
  if (map.medium !== null) levels.push("medium");
  if (map.high !== null) levels.push("high");
  if (typeof map.xhigh === "string") levels.push("xhigh");
  if (typeof map.max === "string") levels.push("max");

  return levels;
}

/**
 * Resolves the exact HTTP request endpoint URL for a given protocol + baseUrl + modelId.
 * Shared by the Settings UI live endpoint preview AND the backend connectivity tester.
 */
export function resolveProviderEndpointUrl(
  api: ProviderApiProtocol,
  rawBaseUrl: string,
  modelId = "<model>"
): string {
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) return "";

  if (api === "anthropic-messages") {
    if (baseUrl.endsWith("/messages")) return baseUrl;
    if (baseUrl.endsWith("/v1")) return `${baseUrl}/messages`;
    return `${baseUrl}/v1/messages`;
  }

  if (api === "google-generative-ai") {
    const cleanModel = encodeURIComponent(modelId || "<model>");
    if (baseUrl.includes(":generateContent")) return baseUrl;
    return `${baseUrl}/models/${cleanModel}:generateContent`;
  }

  if (api === "openai-responses") {
    if (baseUrl.endsWith("/responses")) return baseUrl;
    return `${baseUrl}/responses`;
  }

  // openai-completions
  if (baseUrl.endsWith("/chat/completions")) return baseUrl;
  return `${baseUrl}/chat/completions`;
}

/**
 * Builds the exact Pi `models.json` provider object for either:
 * 1. Backend `pi-sync.ts` (with the decrypted API key)
 * 2. Settings UI live `models.json` preview (with masked API key)
 */
export function buildPiModelsJsonProviderEntry(input: {
  name?: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compat?: ProviderCompatConfig;
  models: ModelDefinitionItem[];
}): Record<string, unknown> {
  const providerHeaders = sanitizeHeadersMap(input.headers);
  const providerCompat = pruneEmptyCompat(input.compat);
  const normalizedBaseUrl = input.baseUrl.trim().replace(/\/+$/, "");

  const entry: Record<string, unknown> = {
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    baseUrl: normalizedBaseUrl,
    api: input.api,
    apiKey: input.apiKey,
    ...(providerHeaders ? { headers: providerHeaders } : {}),
    ...(input.authHeader ? { authHeader: true } : {}),
    ...(providerCompat ? { compat: providerCompat } : {}),
    models: input.models.map((m) => {
      const mode =
        m.thinkingMode === "none" || m.thinkingMode === "toggle" || m.thinkingMode === "effort"
          ? m.thinkingMode
          : m.reasoning
            ? "effort"
            : "none";
      const supportsReasoning = mode !== "none";
      const effectiveApi = m.api ?? input.api;
      const modelInput: ModelInputModality[] =
        Array.isArray(m.input) && m.input.length > 0 ? m.input : ["text"];
      const modelHeaders = sanitizeHeadersMap(m.headers);
      const modelCompat = pruneEmptyCompat(m.compat);
      const thinkingLevelMap = supportsReasoning
        ? sanitizeThinkingLevelMap(m.thinkingLevelMap)
        : undefined;

      const modelEntry: Record<string, unknown> = {
        id: m.id,
        name: m.name || m.id,
        ...(m.api && m.api !== input.api ? { api: m.api } : {}),
        ...(m.baseUrl?.trim() ? { baseUrl: m.baseUrl.trim().replace(/\/+$/, "") } : {}),
        reasoning: supportsReasoning,
        input: modelInput,
        ...(typeof m.contextWindow === "number" && m.contextWindow > 0
          ? { contextWindow: m.contextWindow }
          : {}),
        ...(typeof m.maxTokens === "number" && m.maxTokens > 0 ? { maxTokens: m.maxTokens } : {}),
        ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
        ...(modelHeaders ? { headers: modelHeaders } : {}),
        ...(modelCompat
          ? { compat: mergeProviderCompat(effectiveApi, undefined, modelCompat) ?? modelCompat }
          : {}),
        ...(m.samplingParams && Object.keys(m.samplingParams).length > 0
          ? { samplingParams: m.samplingParams }
          : {}),
      };
      return modelEntry;
    }),
  };

  return entry;
}

/**
 * Heuristically infers sensible model defaults (vision modality, thinking mode, context window,
 * maxTokens, and vendor-specific compat overrides) from a model ID and optional provider preset.
 * Used for manual model addition AND `/models` auto-discovery.
 */
export function inferModelMetadataFromId(
  rawId: string,
  options?: {
    preset?: ProviderPresetKey;
    name?: string;
    contextWindow?: number;
    maxTokens?: number;
    inputModalities?: ModelInputModality[];
  }
): ModelDefinitionItem {
  const id = rawId.trim();
  const lower = id.toLowerCase();
  const preset = options?.preset;

  // Vision / image modality inference
  const inferredVision =
    lower.includes("gpt-4o") ||
    lower.includes("gpt-4.1") ||
    lower.includes("gpt-5") ||
    lower.includes("gpt-6") ||
    /\bo[34]\b/.test(lower) ||
    lower.includes("o4-mini") ||
    lower.includes("claude-3") ||
    lower.includes("claude-4") ||
    lower.includes("claude-5") ||
    lower.includes("claude-sonnet-") ||
    lower.includes("claude-opus-") ||
    lower.includes("claude-haiku-") ||
    lower.includes("gemini-") ||
    lower.includes("deepseek-flash") ||
    lower.includes("kimi-k2.5") ||
    lower.includes("kimi-k2.6") ||
    lower.includes("kimi-k3") ||
    lower.includes("glm-5.") ||
    lower.includes("minimax-m4") ||
    lower.includes("qwen4") ||
    lower.includes("qwen3.8") ||
    lower.includes("qwen-vl") ||
    lower.includes("qwen2.5-vl") ||
    lower.includes("qwen3-vl") ||
    lower.includes("glm-4v") ||
    lower.includes("glm-4.5v") ||
    lower.includes("glm-4.6v") ||
    lower.includes("pixtral") ||
    lower.includes("vision") ||
    lower.includes("vl");

  const input: ModelInputModality[] =
    options?.inputModalities && options.inputModalities.length > 0
      ? options.inputModalities
      : inferredVision
        ? ["text", "image"]
        : ["text"];

  // Thinking mode inference
  const isToggleReasoning =
    preset === "zai" ||
    preset === "qwen" ||
    lower.includes("glm-4.5") ||
    lower.includes("glm-4.6") ||
    lower.includes("glm-4.7") ||
    lower.includes("glm-5") ||
    lower.includes("qwen3") ||
    lower.includes("qwen4") ||
    lower.includes("qwq") ||
    lower.includes("kimi-k2-thinking") ||
    lower.includes("kimi-k2.5") ||
    lower.includes("kimi-k3");

  const isEffortReasoning =
    preset === "deepseek" ||
    lower.includes("deepseek-flash") ||
    lower.includes("deepseek-r1") ||
    lower.includes("deepseek-reasoner") ||
    lower.includes("deepseek-v3.2") ||
    lower.includes("deepseek-v4") ||
    lower.includes("deepseek-chat") ||
    /\b(o1|o3|o4)\b/.test(lower) ||
    lower.includes("o4-mini") ||
    lower.includes("gpt-5") ||
    (lower.includes("gpt-6") && !lower.includes("luna")) ||
    lower.includes("claude-sonnet-") ||
    lower.includes("claude-opus-") ||
    lower.includes("claude-haiku-5") ||
    lower.includes("claude-3-7") ||
    lower.includes("claude-3.7") ||
    lower.includes("gemini-2.5") ||
    lower.includes("gemini-3") ||
    lower.includes("gemini-4") ||
    lower.includes("minimax-m4") ||
    lower.includes("thinking") ||
    lower.includes("reasoner");

  const thinkingMode = isEffortReasoning ? "effort" : isToggleReasoning ? "toggle" : "none";

  // Context window & max tokens inference
  let contextWindow = options?.contextWindow ?? 128_000;
  let maxTokens = options?.maxTokens ?? 8_192;
  if (!options?.contextWindow) {
    if (
      lower.includes("gemini-") ||
      lower.includes("gpt-4.1") ||
      lower.includes("gpt-6") ||
      lower.includes("claude-5") ||
      lower.includes("claude-sonnet-5") ||
      lower.includes("claude-opus-5") ||
      lower.includes("claude-haiku-5") ||
      lower.includes("deepseek-flash") ||
      lower.includes("deepseek-v4") ||
      lower.includes("glm-5.4") ||
      lower.includes("kimi-k3") ||
      lower.includes("minimax-m4")
    ) {
      contextWindow = 1_000_000;
    } else if (lower.includes("claude-") || /\bo[34]\b/.test(lower) || lower.includes("o4-mini")) {
      contextWindow = 200_000;
    } else if (lower.includes("kimi-") || lower.includes("qwen3") || lower.includes("qwen4")) {
      contextWindow = 256_000;
    }
  }
  if (!options?.maxTokens) {
    if (
      lower.includes("gemini-") ||
      lower.includes("deepseek-flash") ||
      lower.includes("deepseek-v4") ||
      lower.includes("claude-sonnet-5") ||
      lower.includes("claude-opus-5") ||
      lower.includes("gpt-6.2-astra")
    ) {
      maxTokens = 65_536;
    } else if (
      lower.includes("gpt-6") ||
      lower.includes("glm-5.4") ||
      lower.includes("qwen4") ||
      lower.includes("kimi-k3") ||
      lower.includes("minimax-m4") ||
      lower.includes("claude-haiku-5")
    ) {
      maxTokens = 32_768;
    } else if (
      lower.includes("gpt-4.1") ||
      lower.includes("claude-sonnet-4") ||
      lower.includes("claude-opus-4")
    ) {
      maxTokens = 16_384;
    } else if (lower.includes("o4-mini") || /\bo[34]\b/.test(lower)) {
      maxTokens = 65_536;
    }
  }

  // Model-level compat hints for multi-vendor gateways (OpenRouter / custom proxies)
  let compat: ProviderCompatConfig | undefined;
  if (preset === "openrouter" && lower.startsWith("anthropic/")) {
    compat = { cacheControlFormat: "anthropic" };
  } else if (
    (preset === "custom-openai" || preset === "openrouter") &&
    (lower.includes("deepseek-flash") ||
      lower.includes("deepseek-r1") ||
      lower.includes("deepseek-reasoner") ||
      lower.includes("deepseek-v4") ||
      lower.includes("kimi-k2.6") ||
      lower.includes("kimi-k3"))
  ) {
    compat = {
      requiresReasoningContentOnAssistantMessages: true,
      ...(preset === "custom-openai" ? { thinkingFormat: "deepseek" } : {}),
    };
  }

  return {
    id,
    name: options?.name?.trim() || id,
    reasoning: thinkingMode !== "none",
    thinkingMode,
    input,
    contextWindow,
    maxTokens,
    ...(compat ? { compat } : {}),
  };
}

/**
 * Translates common upstream HTTP/API errors into actionable diagnostics + one-click compat patches.
 */
export function diagnoseProviderError(params: {
  httpStatus?: number;
  message: string;
  api: ProviderApiProtocol;
  compat?: ProviderCompatConfig;
}): ProviderTestDiagnostic | undefined {
  const msg = params.message.toLowerCase();
  const status = params.httpStatus;

  if (
    status === 401 ||
    status === 403 ||
    msg.includes("invalid api key") ||
    msg.includes("unauthorized") ||
    msg.includes("authentication")
  ) {
    return {
      title: "鉴权失败（API Key 或请求头不匹配）",
      hint:
        params.api === "anthropic-messages"
          ? "请确认 API Key 有效；部分第三方 Anthropic 代理需要改用 Bearer 鉴权，可在「兼容性与高级」中开启 authHeader 或配置自定义请求头。"
          : "请确认 API Key 有效且未过期；若网关要求自定义鉴权头，请在「兼容性与高级 → 自定义请求头」中添加。",
      ...(params.api === "anthropic-messages" ? { suggestedAuthHeader: true } : {}),
    };
  }

  if (status === 404 || msg.includes("not found") || msg.includes("404 page not found")) {
    return {
      title: "接口路径 404（Base URL 或协议不匹配）",
      hint:
        params.api === "anthropic-messages"
          ? "Anthropic 协议会自动请求 /v1/messages，请确认 Base URL 未重复拼接路径，且该模型 ID 在服务商处存在。"
          : "请核对 Base URL 是否缺少 /v1 后缀（例如 https://api.example.com/v1），并确认所选 API 协议与模型 ID 正确。",
    };
  }

  if (
    (msg.includes("developer") &&
      (msg.includes("role") || msg.includes("invalid") || msg.includes("unsupported"))) ||
    msg.includes("messages.0.role")
  ) {
    return {
      title: "上游不支持 developer 角色",
      hint: "该网关只接受传统 system 角色，建议关闭 supportsDeveloperRole。",
      suggestedCompatPatch: { supportsDeveloperRole: false },
    };
  }

  if (
    msg.includes("max_completion_tokens") &&
    (msg.includes("unsupported") ||
      msg.includes("unknown") ||
      msg.includes("unrecognized") ||
      msg.includes("invalid") ||
      msg.includes("not allowed"))
  ) {
    return {
      title: "上游不识别 max_completion_tokens 字段",
      hint: "多数非 OpenAI 官方中转站只接受 max_tokens，建议将 maxTokensField 切换为 max_tokens。",
      suggestedCompatPatch: { maxTokensField: "max_tokens" },
    };
  }

  if (msg.includes("max_tokens") && msg.includes("max_completion_tokens")) {
    return {
      title: "该模型要求使用 max_completion_tokens",
      hint: "OpenAI 新一代推理模型拒绝旧的 max_tokens 参数，建议将 maxTokensField 切换为 max_completion_tokens。",
      suggestedCompatPatch: { maxTokensField: "max_completion_tokens" },
    };
  }

  if (
    msg.includes("reasoning_effort") &&
    (msg.includes("unsupported") ||
      msg.includes("unknown") ||
      msg.includes("invalid") ||
      msg.includes("not supported"))
  ) {
    return {
      title: "上游不支持 reasoning_effort 参数",
      hint: "建议关闭 supportsReasoningEffort，并按厂商切换对应的 thinkingFormat（如 zai / qwen / deepseek）。",
      suggestedCompatPatch: { supportsReasoningEffort: false },
    };
  }

  if (msg.includes("reasoning_content")) {
    return {
      title: "多轮对话需要回放 reasoning_content",
      hint: "DeepSeek / Kimi 等推理模型在多轮工具调用时要求 assistant 消息包含 reasoning_content 字段。",
      suggestedCompatPatch: { requiresReasoningContentOnAssistantMessages: true },
    };
  }

  if (
    msg.includes("store") &&
    (msg.includes("unsupported") || msg.includes("unknown") || msg.includes("extra_forbidden"))
  ) {
    return {
      title: "上游不支持 store 参数",
      hint: "建议关闭 supportsStore。",
      suggestedCompatPatch: { supportsStore: false },
    };
  }

  if (
    msg.includes("strict") &&
    (msg.includes("tool") ||
      msg.includes("function") ||
      msg.includes("schema") ||
      msg.includes("unsupported") ||
      msg.includes("unknown"))
  ) {
    return {
      title: "上游不支持工具 strict 模式",
      hint: "建议关闭 supportsStrictMode，以普通 JSON Schema 发送工具定义。",
      suggestedCompatPatch: { supportsStrictMode: false },
    };
  }

  if (msg.includes("stream_options") || msg.includes("include_usage")) {
    return {
      title: "上游不支持流式 stream_options.include_usage",
      hint: "建议关闭 supportsUsageInStreaming。",
      suggestedCompatPatch: { supportsUsageInStreaming: false },
    };
  }

  if (msg.includes("cache_control") && params.api === "anthropic-messages") {
    return {
      title: "上游不支持工具级 cache_control",
      hint: "Fireworks 及部分 Anthropic 兼容代理拒绝工具上的 cache_control 标记，建议关闭 supportsCacheControlOnTools。",
      suggestedCompatPatch: { supportsCacheControlOnTools: false },
    };
  }

  if (
    msg.includes("temperature") &&
    (msg.includes("unsupported") ||
      msg.includes("not supported") ||
      msg.includes("only") ||
      msg.includes("invalid"))
  ) {
    return {
      title: "该模型不支持自定义 temperature 参数",
      hint: "建议关闭 supportsTemperature。",
      suggestedCompatPatch: { supportsTemperature: false },
    };
  }

  if (
    msg.includes("model") &&
    (msg.includes("not found") || msg.includes("does not exist") || msg.includes("invalid model"))
  ) {
    return {
      title: "模型 ID 不存在或无权访问",
      hint: "请切换到「模型管理」Tab 点击「从接口拉取模型」获取该网关实际开放的模型 ID。",
    };
  }

  return undefined;
}
