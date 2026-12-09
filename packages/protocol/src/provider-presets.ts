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
    description: "OpenAI 官方 /responses 协议（GPT-6.2 / GPT-6 等）",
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
    description: "DeepSeek 官方开放平台，1M 上下文，支持多模态与思考强度调节",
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
        id: "deepseek-flash",
        name: "DeepSeek Flash",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: {
          off: "none",
          minimal: "low",
          low: "low",
          medium: "high",
          high: "high",
          max: "max",
        },
        input: ["text", "image"],
        contextWindow: 1_048_576,
        maxTokens: 65_536,
      },
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: {
          off: "none",
          minimal: "low",
          low: "low",
          medium: "high",
          high: "high",
          max: "max",
        },
        input: ["text"],
        contextWindow: 1_048_576,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "deepseek-flash",
  },
  {
    preset: "openai",
    category: "official",
    defaultProviderKey: "openai",
    label: "OpenAI",
    description: "OpenAI 官方 Responses API（GPT-6.2 / GPT-6 系列）",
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
        id: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_050_000,
        maxTokens: 32_768,
      },
      {
        id: "gpt-6.2-astra",
        name: "GPT-6.2 Astra",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_050_000,
        maxTokens: 65_536,
      },
      {
        id: "gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "gpt-6-luna",
        name: "GPT-6 Luna",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "gpt-6.2-sol",
  },
  {
    preset: "anthropic",
    category: "official",
    defaultProviderKey: "anthropic",
    label: "Anthropic",
    description: "Anthropic Claude 5.5 系列，1M 上下文与自适应思考",
    brandHint: "claude",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    apiKeyPlaceholder: "sk-ant-...",
    requiresApiKey: true,
    compatProfile: "auto",
    models: [
      {
        id: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "claude-haiku-5-5",
        name: "Claude Haiku 5.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
    ],
    defaultModelId: "claude-sonnet-5-5",
  },
  {
    preset: "google",
    category: "official",
    defaultProviderKey: "google",
    label: "Google Gemini",
    description: "Google Gemini 4 系列（1M+ 上下文与原生全模态推理）",
    brandHint: "gemini",
    api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiKeyPlaceholder: "AIza...",
    requiresApiKey: true,
    compatProfile: "auto",
    models: [
      {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        reasoning: true,
        thinkingMode: "effort",
        thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
      {
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "gemini-4-neon",
  },

  // --- China Providers (ported compat rules from earendil-works/pi catalog) ---
  {
    preset: "zai",
    category: "china",
    defaultProviderKey: "zai-coding-cn",
    label: "智谱 Z.AI (GLM)",
    description: "智谱开放平台 / Coding Plan，1M 上下文与泛编程多模态",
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
        id: "glm-5.4",
        name: "GLM-5.4",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "glm-4.7",
        name: "GLM-4.7",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 200_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "glm-5.4",
  },
  {
    preset: "qwen",
    category: "china",
    defaultProviderKey: "qwen",
    label: "阿里云百炼 / 通义 Qwen",
    description: "DashScope 官方接口，旗舰多模态推理与长程工具调用",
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
        id: "qwen4-max",
        name: "Qwen4 Max",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 256_000,
        maxTokens: 32_768,
      },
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
        id: "qwen3.8-omni-flash",
        name: "Qwen3.8 Omni Flash",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 256_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "qwen4-max",
  },
  {
    preset: "moonshot",
    category: "china",
    defaultProviderKey: "moonshotai-cn",
    label: "月之暗面 Kimi",
    description: "Moonshot 官方平台，1M 上下文与长程深度推理",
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
        id: "kimi-k3.1-pro",
        name: "Kimi K3.1 Pro",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
      {
        id: "kimi-k3.1-pro-highspeed",
        name: "Kimi K3.1 Pro Highspeed",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
    ],
    defaultModelId: "kimi-k3.1-pro",
  },
  {
    preset: "minimax",
    category: "china",
    defaultProviderKey: "minimax-cn",
    label: "MiniMax",
    description: "MiniMax 官方平台，1M 上下文与高性价比 Agent 能力",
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
        id: "MiniMax-M4",
        name: "MiniMax M4",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 32_768,
      },
    ],
    defaultModelId: "MiniMax-M4",
  },

  // --- Gateways & Proxies ---
  {
    preset: "openrouter",
    category: "gateway",
    defaultProviderKey: "openrouter",
    label: "OpenRouter",
    description: "多模型统一路由网关，一个密钥调用主流闭源与开源模型",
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
        id: "anthropic/claude-sonnet-5-5",
        name: "Claude Sonnet 5.5 (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
        compat: { cacheControlFormat: "anthropic" },
      },
      {
        id: "openai/gpt-6.2-sol",
        name: "GPT-6.2 Sol (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_050_000,
        maxTokens: 32_768,
      },
      {
        id: "deepseek/deepseek-flash",
        name: "DeepSeek Flash (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_048_576,
        maxTokens: 65_536,
      },
      {
        id: "google/gemini-4-neon",
        name: "Gemini 4 Neon (OR)",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "anthropic/claude-sonnet-5-5",
  },
  {
    preset: "custom-openai",
    category: "gateway",
    defaultProviderKey: "custom-openai",
    label: "自定义 OpenAI 兼容",
    description: "OneAPI / NewAPI / LiteLLM / 硅基流动 / 火山方舟等兼容中转",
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
        id: "gpt-6-luna",
        name: "GPT-6 Luna",
        reasoning: false,
        thinkingMode: "none",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "gpt-6-luna",
    isCustom: true,
  },
  {
    preset: "custom-anthropic",
    category: "gateway",
    defaultProviderKey: "custom-anthropic",
    label: "自定义 Anthropic 兼容",
    description: "任意 Anthropic Messages 协议代理或私有端点",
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
        id: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        reasoning: true,
        thinkingMode: "effort",
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 65_536,
      },
    ],
    defaultModelId: "claude-sonnet-5-5",
    isCustom: true,
  },

  // --- Local / Self-hosted ---
  {
    preset: "ollama",
    category: "local",
    defaultProviderKey: "ollama",
    label: "Ollama 本地部署",
    description: "免密钥接入本机或局域网 Ollama，支持一键拉取本地模型",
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
        id: "qwen3-coder:30b",
        name: "Qwen3 Coder 30B",
        reasoning: true,
        thinkingMode: "toggle",
        input: ["text"],
        contextWindow: 131_072,
        maxTokens: 16_384,
      },
    ],
    defaultModelId: "qwen3-coder:30b",
    isCustom: true,
  },
  {
    preset: "vllm",
    category: "local",
    defaultProviderKey: "vllm",
    label: "vLLM / SGLang 自部署",
    description: "私有 vLLM / SGLang 高并发推理引擎",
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
