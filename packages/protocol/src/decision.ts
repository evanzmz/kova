export type DecisionModelMode = "text_llm" | "system_one";

export type SystemOnePresetKey = "typesafe" | "vercel-gateway" | "custom";

export type LowConfidencePolicy = "fallback_text" | "thread" | "inline";

export type RoomRoutingTarget = "inline" | "thread";

export type RoomTaskCategory = "quick_qa" | "code_edit" | "investigation" | "command" | "planning";

export interface SystemOnePresetTemplate {
  key: SystemOnePresetKey;
  label: string;
  description: string;
  baseUrl: string;
  defaultModelId: string;
  apiKeyPlaceholder: string;
}

export const SYSTEM_ONE_PRESETS: readonly SystemOnePresetTemplate[] = [
  {
    key: "typesafe",
    label: "TypeSafe AI 官方",
    description: "直连 TypeSafe System One（Jev），零文本生成、毫秒级结构化分类与置信度输出",
    baseUrl: "https://api.typesafe.ai",
    defaultModelId: "jev-latest",
    apiKeyPlaceholder: "ts_...",
  },
  {
    key: "vercel-gateway",
    label: "Vercel AI Gateway",
    description: "通过 Vercel AI Gateway 路由至 TypeSafe Jev（统一计费与观测）",
    baseUrl: "https://ai-gateway.vercel.sh/typesafe",
    defaultModelId: "jev-latest",
    apiKeyPlaceholder: "vck_...",
  },
  {
    key: "custom",
    label: "自定义 System One 兼容端点",
    description: "指向自托管或代理的 /v1/systemone 兼容接口",
    baseUrl: "https://api.typesafe.ai",
    defaultModelId: "jev-latest",
    apiKeyPlaceholder: "Bearer API Key",
  },
] as const;

export function getSystemOnePreset(key: SystemOnePresetKey): SystemOnePresetTemplate {
  return SYSTEM_ONE_PRESETS.find((p) => p.key === key) ?? SYSTEM_ONE_PRESETS[0];
}

export function normalizeSystemOneEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (!clean) return "https://api.typesafe.ai/v1/systemone";
  if (/\/v1\/systemone$/i.test(clean) || /\/systemone$/i.test(clean)) {
    return clean;
  }
  if (/\/v1$/i.test(clean)) {
    return `${clean}/systemone`;
  }
  return `${clean}/v1/systemone`;
}

export interface WorkspaceDecisionConfigItem {
  workspaceId: string;
  mode: DecisionModelMode;
  textProviderId: string | null;
  textModelId: string | null;
  systemOnePreset: SystemOnePresetKey;
  systemOneBaseUrl: string;
  systemOneApiKeyMasked: string;
  hasSystemOneApiKey: boolean;
  systemOneModelId: string;
  /** Confidence threshold in [0, 1] for System One routing (default 0.75). */
  confidenceThreshold: number;
  lowConfidencePolicy: LowConfidencePolicy;
  lastTestedAt?: string;
  lastTestStatus?: "ok" | "error";
  lastTestMessage?: string;
  updatedAt: string;
}

export interface UpdateWorkspaceDecisionConfigInput {
  workspaceId: string;
  mode: DecisionModelMode;
  textProviderId?: string | null;
  textModelId?: string | null;
  systemOnePreset?: SystemOnePresetKey;
  systemOneBaseUrl?: string;
  /** Empty string clears nothing unless explicitly passed non-empty to rotate key. */
  systemOneApiKey?: string;
  systemOneModelId?: string;
  confidenceThreshold?: number;
  lowConfidencePolicy?: LowConfidencePolicy;
}

export interface TestWorkspaceDecisionConfigInput {
  workspaceId: string;
  sampleMessage?: string;
  draft?: Partial<UpdateWorkspaceDecisionConfigInput>;
}

export interface RoomRoutingDecision {
  route: RoomRoutingTarget;
  category: RoomTaskCategory;
  confidence: number;
  threadTitle: string;
  reason: string;
  engine: "text_llm" | "system_one" | "fallback";
  latencyMs: number;
  rawScores?: {
    probabilities?: Record<string, number>;
    complexityLevel?: string;
    needsToolsProbability?: number;
  };
}

export interface DecisionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  decision?: RoomRoutingDecision;
  modelLabel?: string;
}
