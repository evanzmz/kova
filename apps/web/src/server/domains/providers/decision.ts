import {
  detectOpenAICompletionsCompat,
  mergeProviderCompat,
  normalizeSystemOneEndpoint,
  resolveProviderEndpointUrl,
  sanitizeHeadersMap,
  type DecisionTestResult,
  type ModelDefinitionItem,
  type ProviderApiProtocol,
  type RoomRoutingDecision,
  type RoomRoutingTarget,
  type RoomTaskCategory,
  type TestWorkspaceDecisionConfigInput,
  type UpdateWorkspaceDecisionConfigInput,
} from "@kova/protocol";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  getDecryptedWorkspaceDecisionConfig,
  getWorkspaceDecisionConfig,
  recordDecisionTestResult,
  upsertWorkspaceDecisionConfig,
} from "./decision-repo";
import { listDecryptedEnabledProviders, type DecryptedModelProviderRecord } from "./repo";

const DECISION_TIMEOUT_MS = 4500;
const SUMMARY_TIMEOUT_MS = 18_000;

const VALID_CATEGORIES = new Set<RoomTaskCategory>([
  "quick_qa",
  "code_edit",
  "investigation",
  "command",
  "planning",
]);

const ROUTING_DECISION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["route", "category", "confidence", "threadTitle", "reason"],
  properties: {
    route: {
      type: "string",
      enum: ["inline", "thread"],
      description:
        "inline for quick conversational reply directly in group chat; thread for substantive or multi-step work in an isolated secondary session.",
    },
    category: {
      type: "string",
      enum: ["quick_qa", "code_edit", "investigation", "command", "planning"],
    },
    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
    },
    threadTitle: {
      type: "string",
      description:
        "Concise 6-16 character Chinese task title when route is thread; empty string when route is inline.",
    },
    reason: {
      type: "string",
      description: "One brief sentence explaining the decision.",
    },
  },
} as const;

const GEMINI_ROUTING_SCHEMA = {
  type: "OBJECT",
  required: ["route", "category", "confidence", "threadTitle", "reason"],
  properties: {
    route: { type: "STRING", enum: ["inline", "thread"] },
    category: {
      type: "STRING",
      enum: ["quick_qa", "code_edit", "investigation", "command", "planning"],
    },
    confidence: { type: "NUMBER" },
    threadTitle: { type: "STRING" },
    reason: { type: "STRING" },
  },
} as const;

export interface EvaluateRoomRoutingParams {
  workspaceId: string;
  roomName: string;
  agentName: string;
  agentHandle: string;
  agentRole?: string;
  isLocalRuntime?: boolean;
  userContent: string;
  hasAttachments?: boolean;
  recentMessages?: { senderName: string; content: string }[];
  draftConfig?: Partial<UpdateWorkspaceDecisionConfigInput>;
}

export function extractQuickThreadTitle(rawText: string, agentHandle?: string): string {
  let cleaned = rawText.replace(/\s+/g, " ").trim();
  if (agentHandle) {
    cleaned = cleaned.replace(new RegExp(`@${agentHandle}\\b`, "gi"), "").trim();
  }
  cleaned = cleaned
    .replace(/^@\S+\s*/g, "")
    .replace(/^[，,：:、\s]+/, "")
    .trim();
  if (!cleaned) return "协作任务";
  if (cleaned.length <= 16) return cleaned;
  return `${cleaned.slice(0, 15)}…`;
}

function buildAuthHeaders(params: {
  api: ProviderApiProtocol;
  apiKey: string;
  customHeaders?: Record<string, string>;
  authHeader?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const key = params.apiKey.trim();

  if (params.api === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    if (key) headers["x-api-key"] = key;
  } else if (params.api !== "google-generative-ai") {
    if (key) headers.Authorization = `Bearer ${key}`;
  }

  const extra = sanitizeHeadersMap(params.customHeaders);
  if (extra) Object.assign(headers, extra);
  if (params.authHeader && key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function extractTextFromProviderResponse(api: ProviderApiProtocol, parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return "";
  const rec = parsed as Record<string, unknown>;

  if (api === "anthropic-messages") {
    const content = Array.isArray(rec.content) ? rec.content : [];
    for (const block of content) {
      if (block && typeof block === "object") {
        const b = block as Record<string, unknown>;
        if (b.type === "tool_use" && b.input && typeof b.input === "object") {
          return JSON.stringify(b.input);
        }
        if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
          return b.text.trim();
        }
      }
    }
    return "";
  }

  if (api === "google-generative-ai") {
    const candidates = Array.isArray(rec.candidates) ? rec.candidates : [];
    const first = candidates[0] as Record<string, unknown> | undefined;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    return parts
      .map((p) =>
        p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string"
          ? (p as { text: string }).text
          : ""
      )
      .join("")
      .trim();
  }

  if (api === "openai-responses") {
    if (typeof rec.output_text === "string" && rec.output_text.trim()) {
      return rec.output_text.trim();
    }
    const output = Array.isArray(rec.output) ? rec.output : [];
    for (const item of output) {
      if (!item || typeof item !== "object") continue;
      const content = Array.isArray((item as { content?: unknown }).content)
        ? ((item as { content: unknown[] }).content as Record<string, unknown>[])
        : [];
      for (const part of content) {
        if (typeof part.text === "string" && part.text.trim()) {
          return part.text.trim();
        }
      }
    }
    return "";
  }

  const choices = Array.isArray(rec.choices) ? rec.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  if (typeof message?.content === "string") {
    return message.content.trim();
  }
  if (Array.isArray(message?.content)) {
    return message.content
      .map((p) =>
        p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string"
          ? (p as { text: string }).text
          : ""
      )
      .join("")
      .trim();
  }
  return "";
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function resolveTextModelTarget(
  workspaceId: string,
  providerIdOverride?: string | null,
  modelIdOverride?: string | null
): Promise<{
  provider: DecryptedModelProviderRecord;
  modelDef: ModelDefinitionItem;
  label: string;
} | null> {
  const records = (await listDecryptedEnabledProviders(workspaceId)).filter(
    (rec) => rec.item.models.length > 0
  );
  if (records.length === 0) return null;

  let chosen: DecryptedModelProviderRecord | undefined;
  if (providerIdOverride?.trim()) {
    chosen = records.find((rec) => rec.item.id === providerIdOverride.trim());
  }
  if (!chosen) {
    chosen = records.find((rec) => rec.item.isDefault) ?? records[0];
  }
  if (!chosen) return null;

  const modelDef =
    (modelIdOverride?.trim()
      ? chosen.item.models.find((m) => m.id === modelIdOverride.trim())
      : undefined) ??
    (chosen.item.defaultModelId
      ? chosen.item.models.find((m) => m.id === chosen.item.defaultModelId)
      : undefined) ??
    chosen.item.models[0];

  if (!modelDef) return null;

  return {
    provider: chosen,
    modelDef,
    label: `${chosen.item.name} / ${modelDef.id}`,
  };
}

/**
 * Direct low-latency HTTP completion helper (thinking explicitly disabled where supported).
 * Used for both Structured Output routing decisions and manual thread summaries.
 */
export async function callLightNoThinkingTextModel(params: {
  provider: DecryptedModelProviderRecord;
  modelDef: ModelDefinitionItem;
  systemPrompt: string;
  userPrompt: string;
  structuredRouting?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ ok: boolean; text: string; error?: string; latencyMs: number }> {
  const startedAt = Date.now();
  const { provider, modelDef } = params;
  const effectiveApi: ProviderApiProtocol = modelDef.api ?? provider.item.api;
  const effectiveBaseUrl = (modelDef.baseUrl || provider.item.baseUrl).trim().replace(/\/+$/, "");
  const endpointUrl = resolveProviderEndpointUrl(effectiveApi, effectiveBaseUrl, modelDef.id);
  const mergedCompat = mergeProviderCompat(effectiveApi, provider.item.compat, modelDef.compat);
  const mergedHeaders = {
    ...(sanitizeHeadersMap(provider.item.headers) ?? {}),
    ...(sanitizeHeadersMap(modelDef.headers) ?? {}),
  };
  const headers = buildAuthHeaders({
    api: effectiveApi,
    apiKey: provider.apiKey,
    customHeaders: mergedHeaders,
    authHeader: provider.item.authHeader,
  });

  const maxTokens = params.maxTokens ?? (params.structuredRouting ? 220 : 600);
  const timeoutMs = params.timeoutMs ?? DECISION_TIMEOUT_MS;

  const sendOnce = async (
    relaxedMode: boolean
  ): Promise<{ ok: boolean; status: number; text: string; rawText: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let url = endpointUrl;
      let body: Record<string, unknown>;

      if (effectiveApi === "anthropic-messages") {
        // Omitting `thinking` keeps Anthropic in fast non-thinking mode.
        body = {
          model: modelDef.id,
          max_tokens: maxTokens,
          temperature: 0,
          system: params.systemPrompt,
          messages: [{ role: "user", content: params.userPrompt }],
        };
        if (params.structuredRouting && !relaxedMode) {
          body.tools = [
            {
              name: "emit_room_decision",
              description: "Emit the structured room routing decision.",
              input_schema: ROUTING_DECISION_JSON_SCHEMA,
            },
          ];
          body.tool_choice = { type: "tool", name: "emit_room_decision" };
        }
      } else if (effectiveApi === "google-generative-ai") {
        const key = provider.apiKey.trim();
        url = key ? `${endpointUrl}?key=${encodeURIComponent(key)}` : endpointUrl;
        const generationConfig: Record<string, unknown> = {
          temperature: 0,
          maxOutputTokens: maxTokens,
        };
        if (!relaxedMode) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        if (params.structuredRouting) {
          generationConfig.responseMimeType = "application/json";
          if (!relaxedMode) {
            generationConfig.responseSchema = GEMINI_ROUTING_SCHEMA;
          }
        }
        body = {
          systemInstruction: { parts: [{ text: params.systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: params.userPrompt }] }],
          generationConfig,
        };
      } else if (effectiveApi === "openai-responses") {
        body = {
          model: modelDef.id,
          instructions: params.systemPrompt,
          input: params.userPrompt,
        };
        if (mergedCompat?.supportsMaxOutputTokens !== false) {
          body.max_output_tokens = maxTokens;
        }
        if (params.structuredRouting && !relaxedMode) {
          body.text = {
            format: {
              type: "json_schema",
              name: "room_routing_decision",
              strict: true,
              schema: ROUTING_DECISION_JSON_SCHEMA,
            },
          };
        }
      } else {
        const detected = detectOpenAICompletionsCompat({
          providerKey: provider.item.providerKey,
          baseUrl: effectiveBaseUrl,
          modelId: modelDef.id,
        });
        const maxTokensField = mergedCompat?.maxTokensField ?? detected.maxTokensField;
        const supportsDeveloperRole =
          mergedCompat?.supportsDeveloperRole ?? detected.supportsDeveloperRole;
        const supportsStrictMode = mergedCompat?.supportsStrictMode ?? detected.supportsStrictMode;
        const thinkingFormat = mergedCompat?.thinkingFormat ?? detected.thinkingFormat;

        const systemRole = modelDef.reasoning && supportsDeveloperRole ? "developer" : "system";
        body = {
          model: modelDef.id,
          [maxTokensField]: maxTokens,
          temperature: 0,
          messages: [
            { role: systemRole, content: params.systemPrompt },
            { role: "user", content: params.userPrompt },
          ],
        };

        // Explicitly disable thinking when supported by the provider/compat profile.
        if (!relaxedMode) {
          const offMapping = modelDef.thinkingLevelMap?.off;
          if (thinkingFormat === "deepseek") {
            body.thinking = { type: "disabled" };
          } else if (thinkingFormat === "qwen" || thinkingFormat === "zai") {
            body.enable_thinking = false;
          } else if (typeof offMapping === "string" && offMapping.trim()) {
            body.reasoning_effort = offMapping.trim();
          }

          if (params.structuredRouting) {
            body.response_format = {
              type: "json_schema",
              json_schema: {
                name: "room_routing_decision",
                strict: supportsStrictMode,
                schema: ROUTING_DECISION_JSON_SCHEMA,
              },
            };
          }
        } else if (params.structuredRouting) {
          body.response_format = { type: "json_object" };
        }
      }

      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const rawText = await res.text();
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      if (!res.ok) {
        return { ok: false, status: res.status, text: "", rawText };
      }
      return {
        ok: true,
        status: res.status,
        text: extractTextFromProviderResponse(effectiveApi, parsed),
        rawText,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let attempt = await sendOnce(false);
    if (!attempt.ok && attempt.status >= 400 && attempt.status < 500) {
      // Retry once in relaxed mode (handles proxies rejecting json_schema / thinking params).
      attempt = await sendOnce(true);
    }
    if (!attempt.ok) {
      return {
        ok: false,
        text: "",
        error: `HTTP ${attempt.status}: ${attempt.rawText.slice(0, 200)}`,
        latencyMs: Date.now() - startedAt,
      };
    }
    return {
      ok: true,
      text: attempt.text,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      text: "",
      error: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - startedAt,
    };
  }
}

function buildStateSummary(params: EvaluateRoomRoutingParams): string {
  const recent = (params.recentMessages ?? [])
    .slice(-4)
    .map((m) => `- ${m.senderName}: ${m.content.replace(/\s+/g, " ").slice(0, 160)}`)
    .join("\n");

  return [
    `群聊名称: ${params.roomName}`,
    `目标智能体: ${params.agentName} (@${params.agentHandle})${params.agentRole ? ` · ${params.agentRole}` : ""}${params.isLocalRuntime ? " [本地代码执行CLI]" : " [云端智能体]"}`,
    `是否附带文件附件: ${params.hasAttachments ? "是" : "否"}`,
    recent ? `近期群消息:\n${recent}` : null,
    `当前触发消息: ${params.userContent}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function fallbackHeuristicDecision(
  params: EvaluateRoomRoutingParams,
  latencyMs: number,
  reason = "按规则兜底分流"
): RoomRoutingDecision {
  const text = params.userContent.trim();
  const looksLikeTask =
    Boolean(params.hasAttachments) ||
    text.length > 70 ||
    /(排查|修复|重构|实现|开发|写一个|改一下|帮我改|单测|测试|部署|分析代码|读取|查看文件|运行|命令|bug|fix|refactor|debug|implement|build|review)/i.test(
      text
    );
  const route: RoomRoutingTarget = looksLikeTask ? "thread" : "inline";
  return {
    route,
    category: route === "thread" ? "code_edit" : "quick_qa",
    confidence: 0.6,
    threadTitle: route === "thread" ? extractQuickThreadTitle(text, params.agentHandle) : "",
    reason,
    engine: "fallback",
    latencyMs,
  };
}

async function evaluateViaTextModel(
  params: EvaluateRoomRoutingParams,
  providerIdOverride?: string | null,
  modelIdOverride?: string | null
): Promise<{ decision: RoomRoutingDecision | null; modelLabel?: string; error?: string }> {
  const target = await resolveTextModelTarget(
    params.workspaceId,
    providerIdOverride,
    modelIdOverride
  );
  if (!target) {
    return { decision: null, error: "未找到可用的已启用文本模型" };
  }

  const systemPrompt = [
    "你是群聊路由判定器。判断用户当前 @ 智能体的消息应该：",
    '- "inline"：轻对话，可基于对话内容简短快速直接回复在群聊中（寒暄、概念解释、简单问答、简短确认）。',
    '- "thread"：重对话/任务，需要开独立二级会话处理（读写或修改代码/文件、排查问题、跑命令、读附件、多步骤分析、写完整方案或长耗时任务）。',
    "仅输出符合 JSON Schema 的严格 JSON，禁止任何额外解释或 Markdown。",
  ].join("\n");

  const userPrompt = [
    buildStateSummary(params),
    "",
    '输出 JSON 字段: {"route":"inline"|"thread","category":"quick_qa"|"code_edit"|"investigation"|"command"|"planning","confidence":0.0~1.0,"threadTitle":"6~16字任务短标题(inline为空)","reason":"一句话理由"}',
  ].join("\n");

  const res = await callLightNoThinkingTextModel({
    provider: target.provider,
    modelDef: target.modelDef,
    systemPrompt,
    userPrompt,
    structuredRouting: true,
    maxTokens: 200,
    timeoutMs: DECISION_TIMEOUT_MS,
  });

  if (!res.ok) {
    return { decision: null, modelLabel: target.label, error: res.error };
  }

  const parsed = parseJsonLoose(res.text);
  if (!parsed) {
    return {
      decision: null,
      modelLabel: target.label,
      error: `模型输出不是合法 JSON: ${res.text.slice(0, 120)}`,
    };
  }

  const route: RoomRoutingTarget = parsed.route === "thread" ? "thread" : "inline";
  const rawCategory = String(parsed.category ?? "");
  const category: RoomTaskCategory = VALID_CATEGORIES.has(rawCategory as RoomTaskCategory)
    ? (rawCategory as RoomTaskCategory)
    : route === "thread"
      ? "code_edit"
      : "quick_qa";
  const confidence =
    typeof parsed.confidence === "number" && !Number.isNaN(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0.8;
  const rawTitle = typeof parsed.threadTitle === "string" ? parsed.threadTitle.trim() : "";
  const threadTitle =
    route === "thread"
      ? rawTitle.slice(0, 24) || extractQuickThreadTitle(params.userContent, params.agentHandle)
      : "";
  const reason =
    typeof parsed.reason === "string" && parsed.reason.trim()
      ? parsed.reason.trim().slice(0, 120)
      : route === "thread"
        ? "任务需要独立会话深入处理"
        : "轻量问答适合直接回复";

  return {
    modelLabel: target.label,
    decision: {
      route,
      category,
      confidence,
      threadTitle,
      reason,
      engine: "text_llm",
      latencyMs: res.latencyMs,
    },
  };
}

async function evaluateViaSystemOne(
  params: EvaluateRoomRoutingParams,
  options: { baseUrl: string; apiKey: string; modelId: string }
): Promise<{ decision: RoomRoutingDecision | null; modelLabel: string; error?: string }> {
  const startedAt = Date.now();
  const endpoint = normalizeSystemOneEndpoint(options.baseUrl);
  const modelLabel = `${options.modelId} (System One)`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DECISION_TIMEOUT_MS);

  try {
    const payload = {
      model: options.modelId,
      state: buildStateSummary(params),
      questions: {
        route: {
          type: "choice",
          instructions:
            "Decide whether this group chat message should receive a quick inline reply in the main room or open a dedicated secondary execution thread.",
          criteria: {
            inline:
              "Short greeting, simple concept explanation, quick opinion, or lightweight Q&A answerable directly in chat without inspecting files or running commands.",
            thread:
              "Requires reading or modifying code/files, running terminal commands, debugging errors, reviewing attachments, multi-step analysis, or long-running tasks.",
          },
        },
        complexity: {
          type: "score",
          instructions: "Rate the execution effort required to fulfill this request.",
          criteria: ["trivial", "moderate", "heavy"],
        },
        needsTools: {
          type: "noul",
          instructions:
            "Does fulfilling this request likely require calling tools, inspecting code/files, or running commands?",
        },
      },
    };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.apiKey.trim()}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed) {
      return {
        decision: null,
        modelLabel,
        error: `System One HTTP ${res.status}: ${rawText.slice(0, 200)}`,
      };
    }

    const answers = (parsed.answers ?? {}) as Record<string, Record<string, unknown>>;
    const routeAnswer = answers.route ?? {};
    const complexityAnswer = answers.complexity ?? {};
    const needsToolsAnswer = answers.needsTools ?? {};

    const choice = routeAnswer.choice === "thread" ? "thread" : "inline";
    const probs = (routeAnswer.probabilities ?? {}) as Record<string, number>;
    const confidence =
      typeof probs[choice] === "number"
        ? Math.max(0, Math.min(1, probs[choice]))
        : typeof routeAnswer.confidence === "number"
          ? Math.max(0, Math.min(1, routeAnswer.confidence))
          : 0.8;

    const complexityLevel =
      typeof complexityAnswer.level === "string" ? complexityAnswer.level : undefined;
    const needsToolsProb =
      typeof needsToolsAnswer.noul === "number" ? needsToolsAnswer.noul : undefined;

    const route: RoomRoutingTarget =
      choice === "thread" || (typeof needsToolsProb === "number" && needsToolsProb >= 0.85)
        ? "thread"
        : "inline";

    const category: RoomTaskCategory =
      route === "inline" ? "quick_qa" : complexityLevel === "heavy" ? "code_edit" : "investigation";

    const latencyMs = Date.now() - startedAt;
    return {
      modelLabel: typeof parsed.model === "string" ? `${parsed.model} (System One)` : modelLabel,
      decision: {
        route,
        category,
        confidence,
        threadTitle:
          route === "thread" ? extractQuickThreadTitle(params.userContent, params.agentHandle) : "",
        reason: `System One (${choice}, 置信度 ${Math.round(confidence * 100)}%)`,
        engine: "system_one",
        latencyMs,
        rawScores: {
          probabilities: probs,
          complexityLevel,
          needsToolsProbability: needsToolsProb,
        },
      },
    };
  } catch (err) {
    return {
      decision: null,
      modelLabel,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluates whether a group chat message targeting an Agent should reply inline
 * or spawn an isolated concurrent secondary thread.
 */
export async function evaluateRoomRouting(
  params: EvaluateRoomRoutingParams
): Promise<{ decision: RoomRoutingDecision; modelLabel?: string; error?: string }> {
  const startedAt = Date.now();
  const stored = await getDecryptedWorkspaceDecisionConfig(params.workspaceId);

  const mode = params.draftConfig?.mode ?? stored.item.mode;
  const textProviderId =
    params.draftConfig?.textProviderId !== undefined
      ? params.draftConfig.textProviderId
      : stored.item.textProviderId;
  const textModelId =
    params.draftConfig?.textModelId !== undefined
      ? params.draftConfig.textModelId
      : stored.item.textModelId;
  const systemOneBaseUrl = params.draftConfig?.systemOneBaseUrl ?? stored.item.systemOneBaseUrl;
  const systemOneModelId = params.draftConfig?.systemOneModelId ?? stored.item.systemOneModelId;
  const systemOneApiKey = params.draftConfig?.systemOneApiKey?.trim() || stored.systemOneApiKey;
  const confidenceThreshold =
    typeof params.draftConfig?.confidenceThreshold === "number"
      ? params.draftConfig.confidenceThreshold > 1
        ? params.draftConfig.confidenceThreshold / 100
        : params.draftConfig.confidenceThreshold
      : stored.item.confidenceThreshold;
  const lowConfidencePolicy =
    params.draftConfig?.lowConfidencePolicy ?? stored.item.lowConfidencePolicy;

  if (mode === "system_one") {
    if (!systemOneApiKey) {
      const textFallback = await evaluateViaTextModel(params, textProviderId, textModelId);
      if (textFallback.decision) {
        return {
          decision: textFallback.decision,
          modelLabel: textFallback.modelLabel,
          error: textFallback.error,
        };
      }
      return {
        decision: fallbackHeuristicDecision(
          params,
          Date.now() - startedAt,
          "未配置 System One API Key"
        ),
        error: "未配置 System One API Key",
      };
    }

    const sysResult = await evaluateViaSystemOne(params, {
      baseUrl: systemOneBaseUrl,
      apiKey: systemOneApiKey,
      modelId: systemOneModelId,
    });

    if (sysResult.decision) {
      if (sysResult.decision.confidence < confidenceThreshold) {
        if (lowConfidencePolicy === "fallback_text") {
          const secondOpinion = await evaluateViaTextModel(params, textProviderId, textModelId);
          if (secondOpinion.decision) {
            return {
              decision: {
                ...secondOpinion.decision,
                latencyMs: Date.now() - startedAt,
                rawScores: sysResult.decision.rawScores,
              },
              modelLabel: `${sysResult.modelLabel} → ${secondOpinion.modelLabel ?? "文本复核"}`,
            };
          }
        } else {
          const overriddenRoute: RoomRoutingTarget =
            lowConfidencePolicy === "thread" ? "thread" : "inline";
          return {
            decision: {
              ...sysResult.decision,
              route: overriddenRoute,
              threadTitle:
                overriddenRoute === "thread"
                  ? sysResult.decision.threadTitle ||
                    extractQuickThreadTitle(params.userContent, params.agentHandle)
                  : "",
            },
            modelLabel: sysResult.modelLabel,
          };
        }
      }
      return { decision: sysResult.decision, modelLabel: sysResult.modelLabel };
    }

    // System One call failed -> silently fall back to text model, then heuristic.
    const textFallback = await evaluateViaTextModel(params, textProviderId, textModelId);
    if (textFallback.decision) {
      return {
        decision: textFallback.decision,
        modelLabel: textFallback.modelLabel,
        error: textFallback.error,
      };
    }
    return {
      decision: fallbackHeuristicDecision(params, Date.now() - startedAt),
      modelLabel: sysResult.modelLabel,
      error: sysResult.error,
    };
  }

  const textResult = await evaluateViaTextModel(params, textProviderId, textModelId);
  if (textResult.decision) {
    return {
      decision: textResult.decision,
      modelLabel: textResult.modelLabel,
      error: textResult.error,
    };
  }
  return {
    decision: fallbackHeuristicDecision(params, Date.now() - startedAt),
    modelLabel: textResult.modelLabel,
    error: textResult.error,
  };
}

/**
 * Generates a concise shareable Chinese summary of a room secondary thread for manual sharing back to the room.
 */
export async function summarizeThreadForRoomShare(params: {
  workspaceId: string;
  roomName: string;
  threadTitle: string;
  agentName: string;
  triggerContent: string;
  messages: { senderName: string; senderKind: string; content: string }[];
}): Promise<string> {
  const fallbackLatest = () => {
    const lastAgent = [...params.messages]
      .reverse()
      .find((m) => m.senderKind === "agent" && m.content.trim());
    if (lastAgent) {
      const text = lastAgent.content.trim();
      return text.length > 600 ? `${text.slice(0, 600)}…` : text;
    }
    return `已完成「${params.threadTitle}」的处理。`;
  };

  const stored = await getWorkspaceDecisionConfig(params.workspaceId);
  const target = await resolveTextModelTarget(
    params.workspaceId,
    stored.mode === "text_llm" ? stored.textProviderId : null,
    stored.mode === "text_llm" ? stored.textModelId : null
  );
  if (!target) {
    return fallbackLatest();
  }

  const transcript = params.messages
    .slice(-12)
    .map((m) => `[${m.senderName}]: ${m.content.slice(0, 1200)}`)
    .join("\n\n");

  const systemPrompt = [
    "你是团队协作总结助手。请把下面的智能体二级执行会话浓缩成一段适合发回群聊的精炼中文结论。",
    "要求：",
    "1. 直接给出核心结论、关键改动或排查结果（使用清晰简短的要点，控制在 3~6 行内）。",
    "2. 不要包含寒暄、不要提及“二级会话”或“决策模型”等系统术语。",
    "3. 保留关键文件名、接口名或结论数据。",
  ].join("\n");

  const userPrompt = [
    `群聊：${params.roomName}`,
    `任务主题：${params.threadTitle}`,
    `执行智能体：${params.agentName}`,
    `原始需求：${params.triggerContent}`,
    "",
    "会话记录：",
    transcript,
  ].join("\n");

  const res = await callLightNoThinkingTextModel({
    provider: target.provider,
    modelDef: target.modelDef,
    systemPrompt,
    userPrompt,
    structuredRouting: false,
    maxTokens: 500,
    timeoutMs: SUMMARY_TIMEOUT_MS,
  });

  if (res.ok && res.text.trim()) {
    return res.text.trim();
  }
  return fallbackLatest();
}

/**
 * Condenses a long Agent Team worker deliverable into a concise handoff summary
 * for downstream dependent tasks and the Kova Team Captain.
 */
export async function summarizeTeamTaskDeliverable(params: {
  workspaceId: string;
  taskSeq: number;
  taskTitle: string;
  assigneeName: string;
  rawOutput: string;
}): Promise<string> {
  const trimmed = params.rawOutput.trim();
  if (!trimmed) return "已完成执行（无文本输出）。";
  if (trimmed.length <= 700) return trimmed;

  const deterministicFallback = () =>
    `${trimmed.slice(0, 480).trim()}\n…（已节选）…\n${trimmed.slice(-220).trim()}`;

  try {
    const stored = await getWorkspaceDecisionConfig(params.workspaceId);
    const target = await resolveTextModelTarget(
      params.workspaceId,
      stored.mode === "text_llm" ? stored.textProviderId : null,
      stored.mode === "text_llm" ? stored.textModelId : null
    );
    if (!target) return deterministicFallback();

    const res = await callLightNoThinkingTextModel({
      provider: target.provider,
      modelDef: target.modelDef,
      systemPrompt:
        "你是多智能体协作摘要助手。请把队员的交付正文浓缩为 250~450 字的精炼中文交付摘要，务必保留：核心结论、关键文件路径/代码改动、验证结果、以及未解决风险。不要寒暄。",
      userPrompt: `子任务 T${params.taskSeq}「${params.taskTitle}」（执行人：${params.assigneeName}）\n\n原始输出：\n${trimmed.slice(0, 6000)}`,
      structuredRouting: false,
      maxTokens: 420,
      timeoutMs: 6500,
    });
    if (res.ok && res.text.trim()) {
      return res.text.trim();
    }
  } catch {
    // Fallback cleanly without blocking orchestration
  }
  return deterministicFallback();
}

export async function updateWorkspaceDecisionModelConfig(
  input: UpdateWorkspaceDecisionConfigInput
) {
  const saved = await upsertWorkspaceDecisionConfig(input);
  await publishWorkbenchEvent({
    type: "decision_config_changed",
    workspaceId: saved.workspaceId,
  });
  return saved;
}

export async function testWorkspaceDecisionModel(
  input: TestWorkspaceDecisionConfigInput
): Promise<DecisionTestResult> {
  const sampleMessage =
    input.sampleMessage?.trim() || "@codex 帮我排查 daemon.ts 断线重连问题并修复";
  const startedAt = Date.now();
  const isTestingSaved = !input.draft;

  const result = await evaluateRoomRouting({
    workspaceId: input.workspaceId,
    roomName: "测试群聊",
    agentName: "Codex CLI",
    agentHandle: "codex",
    agentRole: "代码执行助手",
    isLocalRuntime: true,
    userContent: sampleMessage,
    draftConfig: input.draft,
  });

  const ok = result.decision.engine !== "fallback";
  const message = ok
    ? `判定成功：${result.decision.route === "thread" ? "进入二级会话" : "主群轻回复"}（置信度 ${Math.round(result.decision.confidence * 100)}%）`
    : result.error || "决策模型调用失败，已回退至规则兜底";

  if (isTestingSaved) {
    await recordDecisionTestResult(input.workspaceId, ok ? "ok" : "error", message).catch(() => {});
  }

  return {
    ok,
    message,
    latencyMs: result.decision.latencyMs || Date.now() - startedAt,
    decision: result.decision,
    modelLabel: result.modelLabel,
  };
}
