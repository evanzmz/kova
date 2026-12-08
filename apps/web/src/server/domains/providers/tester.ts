import {
  detectOpenAICompletionsCompat,
  diagnoseProviderError,
  inferModelMetadataFromId,
  mergeProviderCompat,
  resolveProviderEndpointUrl,
  sanitizeHeadersMap,
  type DiscoverProviderModelsResult,
  type ModelDefinitionItem,
  type ModelInputModality,
  type ProviderApiProtocol,
  type ProviderCompatCheckItem,
  type ProviderCompatConfig,
  type ProviderPresetKey,
  type ProviderTestDiagnostic,
} from "@kova/protocol";

export interface ProviderConnectionInput {
  providerKey: string;
  name: string;
  preset?: ProviderPresetKey;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  compat?: ProviderCompatConfig;
  models: ModelDefinitionItem[];
}

export interface ProviderConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  modelId: string;
  httpStatus?: number;
  endpointUrl?: string;
  diagnostic?: ProviderTestDiagnostic;
  compatChecks?: ProviderCompatCheckItem[];
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const rec = payload as Record<string, unknown>;
  if (typeof rec.error === "string" && rec.error.trim()) return rec.error.trim();
  if (rec.error && typeof rec.error === "object") {
    const errObj = rec.error as Record<string, unknown>;
    if (typeof errObj.message === "string" && errObj.message.trim()) {
      return errObj.message.trim();
    }
    if (typeof errObj.type === "string" && errObj.type.trim()) {
      return errObj.type.trim();
    }
  }
  if (typeof rec.message === "string" && rec.message.trim()) return rec.message.trim();
  if (typeof rec.detail === "string" && rec.detail.trim()) return rec.detail.trim();
  return fallback;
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
    if (key) {
      headers["x-api-key"] = key;
    }
  } else if (params.api !== "google-generative-ai") {
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
  }

  const extra = sanitizeHeadersMap(params.customHeaders);
  if (extra) {
    Object.assign(headers, extra);
  }

  if (params.authHeader && key) {
    headers.Authorization = `Bearer ${key}`;
  }

  return headers;
}

/**
 * Pi-aware HTTP connectivity & compatibility probe for configured or draft model providers.
 * Respects per-model protocol/baseUrl overrides, custom headers, authHeader, and resolved Pi compat.
 */
export async function testModelProviderConnection(
  provider: ProviderConnectionInput,
  targetModelId?: string,
  options?: { deepCheck?: boolean }
): Promise<ProviderConnectionTestResult> {
  const startedAt = Date.now();
  const modelDef =
    (targetModelId?.trim()
      ? provider.models.find((m) => m.id === targetModelId.trim())
      : undefined) ?? provider.models[0];
  const modelId = targetModelId?.trim() || modelDef?.id || "";

  if (!modelId) {
    return {
      ok: false,
      message: "请至少添加一个模型 ID 再测试连接",
      latencyMs: Date.now() - startedAt,
      modelId: "",
    };
  }

  const effectiveApi: ProviderApiProtocol = modelDef?.api ?? provider.api;
  const effectiveBaseUrl = normalizeBaseUrl(modelDef?.baseUrl || provider.baseUrl);
  const endpointUrl = resolveProviderEndpointUrl(effectiveApi, effectiveBaseUrl, modelId);
  const mergedCompat = mergeProviderCompat(effectiveApi, provider.compat, modelDef?.compat);
  const mergedHeaders = {
    ...(sanitizeHeadersMap(provider.headers) ?? {}),
    ...(sanitizeHeadersMap(modelDef?.headers) ?? {}),
  };
  const headers = buildAuthHeaders({
    api: effectiveApi,
    apiKey: provider.apiKey,
    customHeaders: mergedHeaders,
    authHeader: provider.authHeader,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18_000);
  const compatChecks: ProviderCompatCheckItem[] = [];

  try {
    let url = endpointUrl;
    let body: Record<string, unknown>;

    if (effectiveApi === "anthropic-messages") {
      body = {
        model: modelId,
        max_tokens: 16,
        messages: [{ role: "user", content: "Reply with OK only." }],
      };
      if (options?.deepCheck) {
        body.system = "Respond briefly.";
      }
    } else if (effectiveApi === "google-generative-ai") {
      const key = provider.apiKey.trim();
      url = key ? `${endpointUrl}?key=${encodeURIComponent(key)}` : endpointUrl;
      body = {
        contents: [{ role: "user", parts: [{ text: "Reply with OK only." }] }],
        generationConfig: { maxOutputTokens: 16 },
      };
    } else if (effectiveApi === "openai-responses") {
      body = {
        model: modelId,
        input: "Reply with OK only.",
      };
      if (mergedCompat?.supportsMaxOutputTokens !== false) {
        body.max_output_tokens = 16;
      }
    } else {
      // openai-completions: resolve effective compat identically to Pi
      const detected = detectOpenAICompletionsCompat({
        providerKey: provider.providerKey,
        baseUrl: effectiveBaseUrl,
        modelId,
      });
      const maxTokensField = mergedCompat?.maxTokensField ?? detected.maxTokensField;
      const supportsDeveloperRole =
        mergedCompat?.supportsDeveloperRole ?? detected.supportsDeveloperRole;
      const supportsStrictMode = mergedCompat?.supportsStrictMode ?? detected.supportsStrictMode;

      const messages: Record<string, unknown>[] = [];
      if (options?.deepCheck) {
        const systemRole = modelDef?.reasoning && supportsDeveloperRole ? "developer" : "system";
        messages.push({ role: systemRole, content: "You are a helpful assistant." });
      }
      messages.push({ role: "user", content: "Reply with OK only." });

      body = {
        model: modelId,
        [maxTokensField]: 16,
        messages,
      };

      if (options?.deepCheck) {
        body.tools = [
          {
            type: "function",
            function: {
              name: "ping_check",
              description: "Diagnostic no-op tool",
              parameters: {
                type: "object",
                properties: {
                  value: { type: "string" },
                },
                required: ["value"],
                additionalProperties: false,
              },
              ...(supportsStrictMode ? { strict: true } : {}),
            },
          },
        ];
        body.tool_choice = "none";
      }
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const errorMsg = extractErrorMessage(parsed, `HTTP ${res.status}: ${text.slice(0, 200)}`);
      const diagnostic = diagnoseProviderError({
        httpStatus: res.status,
        message: errorMsg,
        api: effectiveApi,
        compat: mergedCompat,
      });
      if (options?.deepCheck) {
        compatChecks.push({
          label: "协议与兼容载荷探测",
          ok: false,
          detail: errorMsg,
        });
      }
      return {
        ok: false,
        message: errorMsg,
        latencyMs,
        modelId,
        httpStatus: res.status,
        endpointUrl,
        ...(diagnostic ? { diagnostic } : {}),
        ...(compatChecks.length > 0 ? { compatChecks } : {}),
      };
    }

    if (options?.deepCheck) {
      compatChecks.push({
        label: "基础连通与鉴权",
        ok: true,
        detail: `HTTP ${res.status} · ${latencyMs}ms`,
      });
      if (effectiveApi === "openai-completions") {
        const detected = detectOpenAICompletionsCompat({
          providerKey: provider.providerKey,
          baseUrl: effectiveBaseUrl,
          modelId,
        });
        compatChecks.push({
          label: `Max Tokens 字段 (${mergedCompat?.maxTokensField ?? detected.maxTokensField})`,
          ok: true,
        });
        compatChecks.push({
          label: `角色与工具定义 (${(mergedCompat?.supportsStrictMode ?? detected.supportsStrictMode) ? "strict: true" : "标准 schema"})`,
          ok: true,
        });
      }
    }

    return {
      ok: true,
      message: options?.deepCheck
        ? `深度兼容检测通过 (${modelId} · ${latencyMs}ms)`
        : `连接成功 (${modelId} · ${latencyMs}ms)`,
      latencyMs,
      modelId,
      httpStatus: res.status,
      endpointUrl,
      ...(compatChecks.length > 0 ? { compatChecks } : {}),
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const msg =
      error instanceof Error
        ? error.name === "AbortError"
          ? "连接超时（18s），请检查 Base URL 网络可达性"
          : error.message
        : "模型连接测试失败";
    return {
      ok: false,
      message: msg,
      latencyMs,
      modelId,
      endpointUrl,
      diagnostic: {
        title: "网络请求未能抵达服务端",
        hint: "请确认 Base URL 协议头（http/https）、端口号与代理/防火墙配置；若连接宿主机本地服务，云端沙箱内需使用可达地址。",
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

function resolveModelsDiscoveryUrls(
  api: ProviderApiProtocol,
  rawBaseUrl: string,
  preset?: ProviderPresetKey
): { primary: string; fallback?: string } {
  const base = normalizeBaseUrl(rawBaseUrl)
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/responses$/i, "")
    .replace(/\/messages$/i, "");

  if (api === "anthropic-messages") {
    return {
      primary: base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`,
    };
  }
  if (api === "google-generative-ai") {
    return {
      primary: `${base}/models`,
    };
  }

  const primary = base.endsWith("/models") ? base : `${base}/models`;
  // Ollama supports both /v1/models and native /api/tags
  if (preset === "ollama" || base.includes(":11434")) {
    const ollamaRoot = base.replace(/\/v1$/i, "");
    return {
      primary,
      fallback: `${ollamaRoot}/api/tags`,
    };
  }
  return { primary };
}

function parseDiscoveredModelsPayload(
  payload: unknown,
  api: ProviderApiProtocol,
  preset?: ProviderPresetKey
): ModelDefinitionItem[] {
  if (!payload || typeof payload !== "object") return [];
  const rec = payload as Record<string, unknown>;

  // Google Gemini `{ models: [{ name: "models/gemini-2.5-flash", displayName, inputTokenLimit, outputTokenLimit, supportedGenerationMethods }] }`
  if (api === "google-generative-ai" && Array.isArray(rec.models)) {
    const items: ModelDefinitionItem[] = [];
    for (const raw of rec.models) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      const methods = Array.isArray(entry.supportedGenerationMethods)
        ? (entry.supportedGenerationMethods as unknown[])
        : null;
      if (methods && !methods.includes("generateContent")) continue;
      const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!rawName) continue;
      const id = rawName.replace(/^models\//, "");
      const displayName =
        typeof entry.displayName === "string" && entry.displayName.trim()
          ? entry.displayName.trim()
          : id;
      const contextWindow =
        typeof entry.inputTokenLimit === "number" && entry.inputTokenLimit > 0
          ? entry.inputTokenLimit
          : undefined;
      const maxTokens =
        typeof entry.outputTokenLimit === "number" && entry.outputTokenLimit > 0
          ? entry.outputTokenLimit
          : undefined;
      items.push(
        inferModelMetadataFromId(id, {
          preset,
          name: displayName,
          contextWindow,
          maxTokens,
        })
      );
    }
    return items;
  }

  // Ollama `/api/tags` -> `{ models: [{ name, model }] }`
  if (Array.isArray(rec.models) && !Array.isArray(rec.data)) {
    const items: ModelDefinitionItem[] = [];
    for (const raw of rec.models) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      const id =
        (typeof entry.model === "string" && entry.model.trim()) ||
        (typeof entry.name === "string" && entry.name.trim()) ||
        "";
      if (!id) continue;
      items.push(inferModelMetadataFromId(id, { preset, name: id }));
    }
    return items;
  }

  // Standard OpenAI / OpenRouter / Anthropic / vLLM `{ data: [{ id, display_name?, name?, context_length?, top_provider?, architecture? }] }`
  const list = Array.isArray(rec.data)
    ? rec.data
    : Array.isArray(payload)
      ? (payload as unknown[])
      : [];

  const items: ModelDefinitionItem[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const name =
      (typeof entry.display_name === "string" && entry.display_name.trim()) ||
      (typeof entry.name === "string" && entry.name.trim()) ||
      id;

    const contextWindow =
      (typeof entry.context_length === "number" && entry.context_length > 0
        ? entry.context_length
        : undefined) ??
      (typeof entry.max_model_len === "number" && entry.max_model_len > 0
        ? entry.max_model_len
        : undefined);

    const topProvider =
      entry.top_provider && typeof entry.top_provider === "object"
        ? (entry.top_provider as Record<string, unknown>)
        : undefined;
    const maxTokens =
      typeof topProvider?.max_completion_tokens === "number" &&
      topProvider.max_completion_tokens > 0
        ? topProvider.max_completion_tokens
        : undefined;

    const arch =
      entry.architecture && typeof entry.architecture === "object"
        ? (entry.architecture as Record<string, unknown>)
        : undefined;
    let inputModalities: ModelInputModality[] | undefined;
    if (Array.isArray(arch?.input_modalities)) {
      const mods: ModelInputModality[] = [];
      if (arch.input_modalities.includes("text")) mods.push("text");
      if (arch.input_modalities.includes("image")) mods.push("image");
      if (mods.length > 0) inputModalities = mods;
    }

    items.push(
      inferModelMetadataFromId(id, {
        preset,
        name,
        contextWindow,
        maxTokens,
        inputModalities,
      })
    );
  }

  return items;
}

/**
 * Queries upstream `/models` (or Ollama `/api/tags`) to auto-discover available model IDs and metadata.
 */
export async function discoverProviderModels(input: {
  preset?: ProviderPresetKey;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
}): Promise<DiscoverProviderModelsResult> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl) {
    return { ok: false, models: [], error: "请先输入 Base URL" };
  }

  const urls = resolveModelsDiscoveryUrls(input.api, baseUrl, input.preset);
  const headers = buildAuthHeaders({
    api: input.api,
    apiKey: input.apiKey,
    customHeaders: input.headers,
    authHeader: input.authHeader,
  });
  delete headers["Content-Type"];

  const attemptFetch = async (
    targetUrl: string
  ): Promise<{ ok: boolean; status: number; payload: unknown; rawText: string }> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const finalUrl =
        input.api === "google-generative-ai" && input.apiKey.trim()
          ? `${targetUrl}?key=${encodeURIComponent(input.apiKey.trim())}`
          : targetUrl;
      const res = await fetch(finalUrl, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      const rawText = await res.text();
      let payload: unknown = null;
      try {
        payload = rawText ? JSON.parse(rawText) : null;
      } catch {
        payload = null;
      }
      return { ok: res.ok, status: res.status, payload, rawText };
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    let sourceUrl = urls.primary;
    let res = await attemptFetch(urls.primary);

    if (!res.ok && urls.fallback) {
      const fb = await attemptFetch(urls.fallback);
      if (fb.ok) {
        res = fb;
        sourceUrl = urls.fallback;
      }
    }

    if (!res.ok) {
      const errMsg = extractErrorMessage(
        res.payload,
        `HTTP ${res.status}: ${res.rawText.slice(0, 180)}`
      );
      return {
        ok: false,
        models: [],
        sourceUrl,
        error: `拉取模型列表失败（${errMsg}）`,
      };
    }

    const models = parseDiscoveredModelsPayload(res.payload, input.api, input.preset);
    models.sort((a, b) => a.id.localeCompare(b.id));

    return {
      ok: true,
      models,
      sourceUrl,
      message:
        models.length > 0
          ? `已从接口发现 ${models.length} 个模型`
          : "接口响应成功，但未返回可用模型列表",
    };
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.name === "AbortError"
          ? "拉取模型列表超时（15s）"
          : error.message
        : "拉取模型列表失败";
    return {
      ok: false,
      models: [],
      sourceUrl: urls.primary,
      error: msg,
    };
  }
}
