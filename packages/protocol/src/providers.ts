import type {
  CompatProfileKey,
  ModelInputModality,
  ProviderCompatConfig,
  ThinkingLevelMap,
} from "./provider-compat.js";

export type ProviderApiProtocol =
  "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";

export type ProviderPresetCategory = "official" | "china" | "gateway" | "local";

export type ProviderPresetKey =
  | "deepseek"
  | "openai"
  | "anthropic"
  | "google"
  | "zai"
  | "qwen"
  | "moonshot"
  | "minimax"
  | "openrouter"
  | "ollama"
  | "vllm"
  | "custom-openai"
  | "custom-anthropic";

export type ModelThinkingMode = "none" | "toggle" | "effort";

export interface ModelDefinitionItem {
  id: string;
  name: string;
  /** Optional per-model protocol override (useful for multi-protocol gateways like OneAPI/OpenRouter). */
  api?: ProviderApiProtocol;
  /** Optional per-model Base URL override. */
  baseUrl?: string;
  reasoning?: boolean;
  thinkingMode?: ModelThinkingMode;
  /** Pi-aligned fine-grained thinking level mapping (`string` sent upstream, `null` hides level). */
  thinkingLevelMap?: ThinkingLevelMap;
  /** Supported input modalities (`["text"]` or `["text", "image"]`). */
  input?: ModelInputModality[];
  contextWindow?: number;
  maxTokens?: number;
  /** Optional per-model request headers merged over provider headers. */
  headers?: Record<string, string>;
  /** Optional per-model Pi compat overrides merged over provider compat. */
  compat?: ProviderCompatConfig;
  /** Optional OpenAI-compatible sampling params forwarded into request body. */
  samplingParams?: Record<string, unknown>;
}

export function resolveModelThinkingMode(
  model?: Pick<ModelDefinitionItem, "reasoning" | "thinkingMode"> | null
): ModelThinkingMode {
  if (!model) return "none";
  if (
    model.thinkingMode === "none" ||
    model.thinkingMode === "toggle" ||
    model.thinkingMode === "effort"
  ) {
    return model.thinkingMode;
  }
  return model.reasoning ? "effort" : "none";
}

export interface ProviderStoredCompatConfig {
  headers?: Record<string, string>;
  authHeader?: boolean;
  compatProfile?: CompatProfileKey;
  compat?: ProviderCompatConfig;
}

export type ProviderScope = "workspace" | "user";

export interface ModelProviderItem {
  id: string;
  workspaceId: string;
  scope: ProviderScope;
  ownerUserId?: string | null;
  redacted?: boolean;
  providerKey: string;
  preset: ProviderPresetKey;
  name: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKeyMasked: string;
  hasApiKey: boolean;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compatProfile?: CompatProfileKey;
  compat?: ProviderCompatConfig;
  models: ModelDefinitionItem[];
  defaultModelId: string | null;
  enabled: boolean;
  isDefault: boolean;
  lastTestedAt?: string;
  lastTestStatus?: "ok" | "error";
  lastTestMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelSelectionRef {
  providerId: string;
  providerKey: string;
  providerName: string;
  preset: ProviderPresetKey;
  modelId: string;
  modelName: string;
}

export interface CreateModelProviderInput {
  workspaceId: string;
  scope?: ProviderScope;
  preset: ProviderPresetKey;
  providerKey?: string;
  name: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  /** Optional for local / keyless presets such as Ollama or vLLM. */
  apiKey?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compatProfile?: CompatProfileKey;
  compat?: ProviderCompatConfig;
  models: ModelDefinitionItem[];
  defaultModelId?: string | null;
  enabled?: boolean;
  isDefault?: boolean;
}

export interface UpdateModelProviderInput {
  name?: string;
  api?: ProviderApiProtocol;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  headers?: Record<string, string> | null;
  authHeader?: boolean;
  compatProfile?: CompatProfileKey;
  compat?: ProviderCompatConfig | null;
  models?: ModelDefinitionItem[];
  defaultModelId?: string | null;
  enabled?: boolean;
  isDefault?: boolean;
}

export interface ProviderTestDiagnostic {
  title: string;
  hint: string;
  suggestedCompatPatch?: ProviderCompatConfig;
  suggestedAuthHeader?: boolean;
}

export interface ProviderCompatCheckItem {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  modelId: string;
  message: string;
  testedAt: string;
  httpStatus?: number;
  endpointUrl?: string;
  diagnostic?: ProviderTestDiagnostic;
  compatChecks?: ProviderCompatCheckItem[];
}

export interface TestDraftProviderInput {
  workspaceId: string;
  /** When editing an existing provider and leaving apiKey empty, server reuses stored encrypted key. */
  providerId?: string;
  providerKey?: string;
  name?: string;
  preset?: ProviderPresetKey;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compat?: ProviderCompatConfig;
  models: ModelDefinitionItem[];
  targetModelId?: string;
  deepCheck?: boolean;
}

export interface DiscoverProviderModelsInput {
  workspaceId: string;
  /** When editing an existing provider and leaving apiKey empty, server reuses stored encrypted key. */
  providerId?: string;
  preset?: ProviderPresetKey;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
}

export interface DiscoverProviderModelsResult {
  ok: boolean;
  models: ModelDefinitionItem[];
  sourceUrl?: string;
  message?: string;
  error?: string;
}
