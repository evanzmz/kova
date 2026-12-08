import type { CompatProfileKey, ProviderCompatConfig } from "./provider-compat.js";
import type {
  ModelDefinitionItem,
  ProviderApiProtocol,
  ProviderPresetCategory,
  ProviderPresetKey,
} from "./providers.js";

export interface ProviderPresetTemplate {
  preset: ProviderPresetKey;
  category: ProviderPresetCategory;
  defaultProviderKey: string;
  label: string;
  description: string;
  brandHint: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKeyPlaceholder: string;
  /** When false, API Key can be left blank (e.g. local Ollama / vLLM). */
  requiresApiKey?: boolean;
  compatProfile: CompatProfileKey;
  compat?: ProviderCompatConfig;
  headers?: Record<string, string>;
  authHeader?: boolean;
  models: ModelDefinitionItem[];
  defaultModelId: string;
  isCustom?: boolean;
}

export const PROVIDER_PRESET_CATEGORIES: readonly {
  value: "all" | ProviderPresetCategory;
  label: string;
}[] = [
  { value: "all", label: "全部" },
  { value: "official", label: "官方直连" },
  { value: "china", label: "国产模型" },
  { value: "gateway", label: "聚合与中转" },
  { value: "local", label: "本地 / 私有部署" },
] as const;

export const PROVIDER_API_PROTOCOL_OPTIONS: readonly {
  value: ProviderApiProtocol;
  label: string;
  description: string;
}[] = [
  {
    value: "openai-completions",
    label: "OpenAI Chat Completions",
    description:
      "标准 /chat/completions 协议，兼容 DeepSeek、智谱、通义、Kimi、OpenRouter、vLLM、Ollama 等",
  },
  {
    value: "openai-responses",
    label: "OpenAI Responses API",
    description: "OpenAI 官方新一代 /responses 协议（GPT-4.1 / GPT-5 / o4 等）",
  },
  {
    value: "anthropic-messages",
    label: "Anthropic Messages",
    description: "Anthropic 官方及兼容代理（MiniMax 等）的 /v1/messages 协议",
  },
  {
    value: "google-generative-ai",
    label: "Google Gemini API",
    description: "Google AI Studio / Generative Language API 协议",
  },
] as const;

export const PROVIDER_PRESETS: readonly ProviderPresetTemplate[] = [
  // --- Official ---
  {
    preset: "deepseek",
    category: "official",
    defaultProviderKey: "deepseek",
    label: "DeepSeek",
    description: "DeepSeek 官方开放平台，内置 reasoning_content 回放与 thinking.type 兼容",
    brandHint: "deepseek",
    api: "openai-completions",
    baseUrl: "https://api.deepseek.com",
    apiKeyPlaceholder: "sk-...",
    requiresApiKey: true,
    compatProfile: "deepseek",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      requiresReasoningContentOnAssistantMessages: true,
      thinkingFormat: "deepseek",
      supportsStrictMode: true,
    },
    models: [
      {
        id: "deepseek-chat",
        name: "DeepSeek Chat",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text"],
        contextWindow: 128_000,
        maxTokens: 8_192,
      },
      {
        id: "deepseek-reasoner",
        name: "DeepSeek Reasoner",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high" },
        input: ["text"],
        contextWindow: 128_000,
        maxTokens: 64_000,
      },
    ],
    defaultModelId: "deepseek-chat",
  },
  {
    preset: "openai",
    category: "official",
    defaultProviderKey: "openai",
    label: "OpenAI",
    description: "OpenAI 官方 Responses API（GPT-4.1 / GPT-4o / o4-mini）",
    brandHint: "openai",
    api: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    apiKeyPlaceholder: "sk-proj-...",
    requiresApiKey: true,
    compatProfile: "openai-official",
    compat: {
      supportsDeveloperRole: true,
      supportsStrictMode: true,
    },
    models: [
      {
        id: "gpt-4.1",
        name: "GPT-4.1",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "gpt-4.1-mini",
        name: "GPT-4.1 mini",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "gpt-4o",
        name: "GPT-4o",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 128_000,
        maxTokens: 16_384,
      },
      {
        id: "o4-mini",
        name: "o4-mini",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 100_000,
        compat: { supportsTemperature: false },
      },
    ],
    defaultModelId: "gpt-4.1",
  },
  {
    preset: "anthropic",
    category: "official",
    defaultProviderKey: "anthropic",
    label: "Anthropic",
    description: "Anthropic Claude 官方 Messages API，支持长缓存与视觉输入",
    brandHint: "claude",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    apiKeyPlaceholder: "sk-ant-...",
    requiresApiKey: true,
    compatProfile: "auto",
    models: [
      {
        id: "claude-sonnet-4-5",
        name: "Claude Sonnet 4.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 16_384,
      },
      {
        id: "claude-opus-4-5",
        name: "Claude Opus 4.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 16_384,
      },
      {
        id: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 8_192,
      },
    ],
    defaultModelId: "claude-sonnet-4-5",
  },
  {
    preset: "google",
    category: "official",
    defaultProviderKey: "google",
    label: "Google Gemini",
    description: "Google AI Studio Gemini 系列模型（1M 超长上下文 + 视觉）",
    brandHint: "gemini",
    api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiKeyPlaceholder: "AIza...",
    requiresApiKey: true,
    compatProfile: "auto",
    models: [
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "gemini-2.5-flash-lite",
        name: "Gemini 2.5 Flash-Lite",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "gemini-2.5-flash",
  },

  // --- China Providers (ported compat rules from earendil-works/pi catalog) ---
  {
    preset: "zai",
    category: "china",
    defaultProviderKey: "zai-coding-cn",
    label: "智谱 Z.AI (GLM)",
    description: "智谱开放平台 / Coding Plan，预置 zai 思考协议与 tool_stream 兼容",
    brandHint: "zhipu",
    api: "openai-completions",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    apiKeyPlaceholder: "输入智谱 API Key",
    requiresApiKey: true,
    compatProfile: "zai",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "zai",
      zaiToolStream: true,
      supportsStrictMode: true,
    },
    models: [
      {
        id: "glm-4.7",
        name: "GLM-4.7",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 200_000,
        maxTokens: 16_384,
      },
      {
        id: "glm-4.5-air",
        name: "GLM-4.5-Air",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 128_000,
        maxTokens: 16_384,
        compat: { zaiToolStream: false },
      },
    ],
    defaultModelId: "glm-4.7",
  },
  {
    preset: "qwen",
    category: "china",
    defaultProviderKey: "qwen",
    label: "阿里云百炼 / 通义 Qwen",
    description: "DashScope 兼容接口，预置 enable_thinking 与 thinking_budget 参数",
    brandHint: "qwen",
    api: "openai-completions",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKeyPlaceholder: "sk-...",
    requiresApiKey: true,
    compatProfile: "qwen",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "qwen",
      thinkingTokenBudgetField: "thinking_budget",
      supportsStrictMode: true,
    },
    models: [
      {
        id: "qwen3-coder-plus",
        name: "Qwen3 Coder Plus",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 256_000,
        maxTokens: 16_384,
      },
      {
        id: "qwen-max",
        name: "Qwen Max",
        reasoning: false,
        thinkingMode: "none",
        input: ["text"],
        contextWindow: 128_000,
        maxTokens: 8_192,
      },
      {
        id: "qwen-vl-max",
        name: "Qwen VL Max",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 128_000,
        maxTokens: 8_192,
      },
    ],
    defaultModelId: "qwen3-coder-plus",
  },
  {
    preset: "moonshot",
    category: "china",
    defaultProviderKey: "moonshotai-cn",
    label: "月之暗面 Kimi",
    description: "Moonshot / Kimi 官方接口，预置 max_tokens 与 reasoning_content 回放",
    brandHint: "kimi",
    api: "openai-completions",
    baseUrl: "https://api.moonshot.cn/v1",
    apiKeyPlaceholder: "sk-...",
    requiresApiKey: true,
    compatProfile: "moonshot",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      requiresReasoningContentOnAssistantMessages: true,
    },
    models: [
      {
        id: "kimi-k2.5",
        name: "Kimi K2.5",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 256_000,
        maxTokens: 16_384,
      },
      {
        id: "kimi-k2-thinking",
        name: "Kimi K2 Thinking",
        reasoning: true,
        thinkingMode: "toggle",
        thinkingLevelMap: { off: null },
        input: ["text"],
        contextWindow: 256_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "kimi-k2.5",
  },
  {
    preset: "minimax",
    category: "china",
    defaultProviderKey: "minimax-cn",
    label: "MiniMax",
    description: "MiniMax Anthropic 兼容端点，预置 forceAdaptiveThinking",
    brandHint: "minimax",
    api: "anthropic-messages",
    baseUrl: "https://api.minimaxi.com/anthropic",
    apiKeyPlaceholder: "输入 MiniMax API Key",
    requiresApiKey: true,
    compatProfile: "minimax-anthropic",
    compat: {
      forceAdaptiveThinking: true,
    },
    models: [
      {
        id: "MiniMax-M2.5",
        name: "MiniMax M2.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text"],
        contextWindow: 204_800,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "MiniMax-M2.5",
  },

  // --- Gateways & Proxies ---
  {
    preset: "openrouter",
    category: "gateway",
    defaultProviderKey: "openrouter",
    label: "OpenRouter",
    description: "聚合多家模型的统一路由网关，内置 reasoning.effort、会话亲和与 Claude 缓存控制",
    brandHint: "openrouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyPlaceholder: "sk-or-v1-...",
    requiresApiKey: true,
    compatProfile: "openrouter",
    compat: {
      thinkingFormat: "openrouter",
      supportsStrictMode: true,
      sendSessionAffinityHeaders: true,
      sessionAffinityFormat: "openrouter",
    },
    models: [
      {
        id: "anthropic/claude-sonnet-4.5",
        name: "Claude Sonnet 4.5 (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 16_384,
        compat: { cacheControlFormat: "anthropic" },
      },
      {
        id: "openai/gpt-4.1",
        name: "GPT-4.1 (OR)",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "deepseek/deepseek-chat-v3-0324",
        name: "DeepSeek V3 (OR)",
        reasoning: false,
        thinkingMode: "none",
        input: ["text"],
        contextWindow: 128_000,
        maxTokens: 8_192,
      },
      {
        id: "google/gemini-2.5-flash",
        name: "Gemini 2.5 Flash (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "anthropic/claude-sonnet-4.5",
  },
  {
    preset: "custom-openai",
    category: "gateway",
    defaultProviderKey: "custom-openai",
    label: "自定义 OpenAI 兼容",
    description: "OneAPI / NewAPI / LiteLLM / 硅基流动 / 火山方舟等中转站，默认保守兼容配置",
    brandHint: "openai",
    api: "openai-completions",
    baseUrl: "https://api.example.com/v1",
    apiKeyPlaceholder: "sk-...",
    requiresApiKey: true,
    compatProfile: "openai-proxy",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
    },
    models: [
      {
        id: "gpt-4o-mini",
        name: "gpt-4o-mini",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 128_000,
        maxTokens: 8_192,
      },
    ],
    defaultModelId: "gpt-4o-mini",
    isCustom: true,
  },
  {
    preset: "custom-anthropic",
    category: "gateway",
    defaultProviderKey: "custom-anthropic",
    label: "自定义 Anthropic 兼容",
    description: "任意 Anthropic Messages 协议代理或私有端点（如 Fireworks / 转发网关）",
    brandHint: "claude",
    api: "anthropic-messages",
    baseUrl: "https://api.example.com",
    apiKeyPlaceholder: "sk-ant-...",
    requiresApiKey: true,
    compatProfile: "anthropic-proxy",
    compat: {
      supportsCacheControlOnTools: false,
      supportsLongCacheRetention: false,
      supportsEagerToolInputStreaming: false,
    },
    models: [
      {
        id: "claude-sonnet-4-5",
        name: "claude-sonnet-4-5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 200_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "claude-sonnet-4-5",
    isCustom: true,
  },

  // --- Local / Self-hosted ---
  {
    preset: "ollama",
    category: "local",
    defaultProviderKey: "ollama",
    label: "Ollama 本地部署",
    description: "免 API Key 接入本机或局域网 Ollama，支持一键拉取本地已安装模型",
    brandHint: "ollama",
    api: "openai-completions",
    baseUrl: "http://localhost:11434/v1",
    apiKeyPlaceholder: "可选（本地 Ollama 免填）",
    requiresApiKey: false,
    compatProfile: "ollama",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
    },
    models: [
      {
        id: "qwen2.5-coder:7b",
        name: "Qwen2.5 Coder 7B",
        reasoning: false,
        thinkingMode: "none",
        input: ["text"],
        contextWindow: 32_768,
        maxTokens: 8_192,
      },
    ],
    defaultModelId: "qwen2.5-coder:7b",
    isCustom: true,
  },
  {
    preset: "vllm",
    category: "local",
    defaultProviderKey: "vllm",
    label: "vLLM / SGLang 自部署",
    description: "私有推理引擎，预置 chat_template_kwargs 与 thinking_token_budget",
    brandHint: "vllm",
    api: "openai-completions",
    baseUrl: "http://localhost:8000/v1",
    apiKeyPlaceholder: "可选（若开启 --api-key 则填写）",
    requiresApiKey: false,
    compatProfile: "vllm",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      thinkingFormat: "qwen-chat-template",
      thinkingTokenBudgetField: "thinking_token_budget",
      supportsStrictMode: false,
    },
    models: [
      {
        id: "Qwen/Qwen3-32B",
        name: "Qwen3 32B",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 131_072,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "Qwen/Qwen3-32B",
    isCustom: true,
  },
] as const;

export function getProviderPreset(preset: ProviderPresetKey): ProviderPresetTemplate {
  return (
    PROVIDER_PRESETS.find((item) => item.preset === preset) ??
    PROVIDER_PRESETS.find((item) => item.preset === "custom-openai") ??
    PROVIDER_PRESETS[0]
  );
}

export function isKeylessEndpoint(preset: ProviderPresetKey, baseUrl?: string): boolean {
  const template = getProviderPreset(preset);
  if (template.requiresApiKey === false) return true;
  const lower = (baseUrl ?? "").trim().toLowerCase();
  return (
    lower.startsWith("http://localhost") ||
    lower.startsWith("http://127.0.0.1") ||
    lower.startsWith("http://host.containers.internal") ||
    lower.startsWith("http://host.docker.internal")
  );
}
