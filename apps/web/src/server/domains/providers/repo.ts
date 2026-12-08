import { randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { modelProviders } from "@/db/schema";
import { decryptSecret, encryptSecret, maskApiKey } from "@/server/infra/crypto";
import {
  isKeylessEndpoint,
  pruneEmptyCompat,
  resolveModelThinkingMode,
  sanitizeHeadersMap,
  sanitizeThinkingLevelMap,
  type CreateModelProviderInput,
  type ModelDefinitionItem,
  type ModelInputModality,
  type ModelProviderItem,
  type ProviderApiProtocol,
  type ProviderPresetKey,
  type ProviderStoredCompatConfig,
  type UpdateModelProviderInput,
} from "@kova/protocol";

export interface DecryptedModelProviderRecord {
  item: ModelProviderItem;
  apiKey: string;
}

const VALID_APIS = new Set<ProviderApiProtocol>([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
]);

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function normalizeInputModalities(raw?: unknown): ModelInputModality[] {
  if (!Array.isArray(raw)) return ["text"];
  const set = new Set<ModelInputModality>();
  for (const item of raw) {
    if (item === "text" || item === "image") {
      set.add(item);
    }
  }
  if (set.size === 0) set.add("text");
  return Array.from(set);
}

function normalizeSamplingParams(raw?: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function normalizeModels(models: ModelDefinitionItem[]): ModelDefinitionItem[] {
  const seen = new Set<string>();
  const normalized: ModelDefinitionItem[] = [];
  for (const raw of models) {
    const id = raw.id?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const thinkingMode = resolveModelThinkingMode(raw);
    const api = raw.api && VALID_APIS.has(raw.api) ? raw.api : undefined;
    const baseUrl = raw.baseUrl?.trim().replace(/\/+$/, "") || undefined;
    const thinkingLevelMap =
      thinkingMode !== "none" ? sanitizeThinkingLevelMap(raw.thinkingLevelMap) : undefined;
    const input = normalizeInputModalities(raw.input);
    const headers = sanitizeHeadersMap(raw.headers);
    const compat = pruneEmptyCompat(raw.compat);
    const samplingParams = normalizeSamplingParams(raw.samplingParams);

    normalized.push({
      id,
      name: raw.name?.trim() || id,
      ...(api ? { api } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      reasoning: thinkingMode !== "none",
      thinkingMode,
      ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
      input,
      contextWindow:
        typeof raw.contextWindow === "number" && raw.contextWindow > 0
          ? raw.contextWindow
          : 128_000,
      maxTokens: typeof raw.maxTokens === "number" && raw.maxTokens > 0 ? raw.maxTokens : 8_192,
      ...(headers ? { headers } : {}),
      ...(compat ? { compat } : {}),
      ...(samplingParams ? { samplingParams } : {}),
    });
  }
  return normalized;
}

function normalizeStoredCompatConfig(
  raw?: ProviderStoredCompatConfig | null
): ProviderStoredCompatConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const headers = sanitizeHeadersMap(raw.headers);
  const compat = pruneEmptyCompat(raw.compat);
  const authHeader = raw.authHeader === true ? true : undefined;
  const compatProfile =
    typeof raw.compatProfile === "string" && raw.compatProfile.trim()
      ? raw.compatProfile
      : undefined;

  const out: ProviderStoredCompatConfig = {
    ...(headers ? { headers } : {}),
    ...(authHeader ? { authHeader } : {}),
    ...(compatProfile ? { compatProfile } : {}),
    ...(compat ? { compat } : {}),
  };
  return Object.keys(out).length > 0 ? out : null;
}

function slugifyProviderKey(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || "provider";
}

function mapRowToItem(row: typeof modelProviders.$inferSelect): ModelProviderItem {
  const models = Array.isArray(row.models) ? normalizeModels(row.models) : [];
  const storedCompat = normalizeStoredCompatConfig(row.compatConfig);
  const hasApiKey = Boolean(row.encryptedApiKey);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    providerKey: row.providerKey,
    preset: row.preset as ProviderPresetKey,
    name: row.name,
    api: row.api as ProviderApiProtocol,
    baseUrl: row.baseUrl,
    apiKeyMasked: hasApiKey ? row.apiKeyMasked : row.apiKeyMasked || "免密钥",
    hasApiKey,
    ...(storedCompat?.headers ? { headers: storedCompat.headers } : {}),
    ...(storedCompat?.authHeader ? { authHeader: true } : {}),
    ...(storedCompat?.compatProfile ? { compatProfile: storedCompat.compatProfile } : {}),
    ...(storedCompat?.compat ? { compat: storedCompat.compat } : {}),
    models,
    defaultModelId: row.defaultModelId ?? models[0]?.id ?? null,
    enabled: row.enabled,
    isDefault: row.isDefault,
    lastTestedAt: row.lastTestedAt ? toIso(row.lastTestedAt) : undefined,
    lastTestStatus:
      row.lastTestStatus === "ok" || row.lastTestStatus === "error"
        ? row.lastTestStatus
        : undefined,
    lastTestMessage: row.lastTestMessage ?? undefined,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function listModelProviders(workspaceId?: string): Promise<ModelProviderItem[]> {
  const rows = workspaceId
    ? await db
        .select()
        .from(modelProviders)
        .where(eq(modelProviders.workspaceId, workspaceId))
        .orderBy(desc(modelProviders.isDefault), asc(modelProviders.createdAt))
    : await db
        .select()
        .from(modelProviders)
        .orderBy(desc(modelProviders.isDefault), asc(modelProviders.createdAt));

  return rows.map(mapRowToItem);
}

export async function listDecryptedEnabledProviders(
  workspaceId: string
): Promise<DecryptedModelProviderRecord[]> {
  const rows = await db
    .select()
    .from(modelProviders)
    .where(and(eq(modelProviders.workspaceId, workspaceId), eq(modelProviders.enabled, true)))
    .orderBy(desc(modelProviders.isDefault), asc(modelProviders.createdAt));

  const results: DecryptedModelProviderRecord[] = [];
  for (const row of rows) {
    try {
      const item = mapRowToItem(row);
      const keyless = isKeylessEndpoint(item.preset, item.baseUrl);
      const apiKey = row.encryptedApiKey ? decryptSecret(row.encryptedApiKey) : "";
      if (!apiKey.trim() && !keyless) continue;
      results.push({
        item,
        apiKey,
      });
    } catch (error) {
      console.error(`[providers] Failed to decrypt API key for provider ${row.id}:`, error);
    }
  }
  return results;
}

export async function getProviderWorkspaceId(providerId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: modelProviders.workspaceId })
    .from(modelProviders)
    .where(eq(modelProviders.id, providerId))
    .limit(1);
  return row?.workspaceId ?? null;
}

export async function getDecryptedProviderById(
  providerId: string
): Promise<DecryptedModelProviderRecord | null> {
  const [row] = await db
    .select()
    .from(modelProviders)
    .where(eq(modelProviders.id, providerId))
    .limit(1);

  if (!row) return null;
  const apiKey = row.encryptedApiKey ? decryptSecret(row.encryptedApiKey) : "";
  return {
    item: mapRowToItem(row),
    apiKey,
  };
}

export async function createModelProviderRecord(
  input: CreateModelProviderInput
): Promise<ModelProviderItem> {
  const normalizedModels = normalizeModels(input.models);
  if (normalizedModels.length === 0) {
    throw new Error("请至少添加一个可用模型 ID");
  }
  const baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("Base URL 不能为空");
  }
  const rawApiKey = (input.apiKey ?? "").trim();
  const keyless = isKeylessEndpoint(input.preset, baseUrl);
  if (!rawApiKey && !keyless) {
    throw new Error("API Key 不能为空");
  }

  const defaultModelId =
    input.defaultModelId && normalizedModels.some((m) => m.id === input.defaultModelId)
      ? input.defaultModelId
      : normalizedModels[0].id;

  const enabled = input.enabled ?? true;
  const encryptedApiKey = rawApiKey ? encryptSecret(rawApiKey) : "";
  const apiKeyMasked = rawApiKey ? maskApiKey(rawApiKey) : "免密钥";
  const compatConfig = normalizeStoredCompatConfig({
    headers: input.headers,
    authHeader: input.authHeader,
    compatProfile: input.compatProfile,
    compat: input.compat,
  });

  const now = new Date();
  const id = `mp-${randomUUID().slice(0, 8)}`;

  const created = await db.transaction(async (tx) => {
    const existingRows = await tx
      .select({
        id: modelProviders.id,
        providerKey: modelProviders.providerKey,
        isDefault: modelProviders.isDefault,
        enabled: modelProviders.enabled,
      })
      .from(modelProviders)
      .where(eq(modelProviders.workspaceId, input.workspaceId));

    const existingKeys = new Set(existingRows.map((r) => r.providerKey));
    const baseKey = slugifyProviderKey(input.providerKey || input.preset || input.name);
    let providerKey = baseKey;
    let suffix = 2;
    while (existingKeys.has(providerKey)) {
      providerKey = `${baseKey}-${suffix}`;
      suffix += 1;
    }

    const hasExistingDefault = existingRows.some((r) => r.isDefault && r.enabled);
    const shouldBeDefault = enabled && (Boolean(input.isDefault) || !hasExistingDefault);

    if (shouldBeDefault) {
      await tx
        .update(modelProviders)
        .set({ isDefault: false, updatedAt: now })
        .where(eq(modelProviders.workspaceId, input.workspaceId));
    }

    const [inserted] = await tx
      .insert(modelProviders)
      .values({
        id,
        workspaceId: input.workspaceId,
        providerKey,
        preset: input.preset,
        name: input.name.trim(),
        api: input.api,
        baseUrl,
        encryptedApiKey,
        apiKeyMasked,
        compatConfig,
        models: normalizedModels,
        defaultModelId,
        enabled,
        isDefault: shouldBeDefault,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return inserted;
  });

  return mapRowToItem(created);
}

export async function updateModelProviderRecord(
  providerId: string,
  input: UpdateModelProviderInput
): Promise<ModelProviderItem> {
  const now = new Date();

  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(modelProviders)
      .where(eq(modelProviders.id, providerId))
      .limit(1);

    if (!existing) {
      throw new Error("模型服务商不存在");
    }

    const nextModels = input.models
      ? normalizeModels(input.models)
      : normalizeModels(existing.models ?? []);
    if (nextModels.length === 0) {
      throw new Error("请至少保留一个模型 ID");
    }

    const requestedDefaultModel =
      input.defaultModelId !== undefined ? input.defaultModelId : existing.defaultModelId;
    const nextDefaultModelId =
      requestedDefaultModel && nextModels.some((m) => m.id === requestedDefaultModel)
        ? requestedDefaultModel
        : nextModels[0].id;

    const nextEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;
    let nextIsDefault = input.isDefault !== undefined ? input.isDefault : existing.isDefault;
    if (!nextEnabled) {
      nextIsDefault = false;
    }

    const existingCompat = normalizeStoredCompatConfig(existing.compatConfig) ?? {};
    const hasCompatPatch =
      input.headers !== undefined ||
      input.authHeader !== undefined ||
      input.compatProfile !== undefined ||
      input.compat !== undefined;

    const nextCompatConfig = hasCompatPatch
      ? normalizeStoredCompatConfig({
          headers: input.headers === null ? undefined : (input.headers ?? existingCompat.headers),
          authHeader: input.authHeader !== undefined ? input.authHeader : existingCompat.authHeader,
          compatProfile:
            input.compatProfile !== undefined ? input.compatProfile : existingCompat.compatProfile,
          compat: input.compat === null ? undefined : (input.compat ?? existingCompat.compat),
        })
      : existing.compatConfig;

    const updates: Partial<typeof modelProviders.$inferInsert> = {
      models: nextModels,
      defaultModelId: nextDefaultModelId,
      enabled: nextEnabled,
      isDefault: nextIsDefault,
      compatConfig: nextCompatConfig,
      updatedAt: now,
    };

    if (input.name !== undefined && input.name.trim()) {
      updates.name = input.name.trim();
    }
    if (input.api !== undefined) {
      updates.api = input.api;
    }
    if (input.baseUrl !== undefined && input.baseUrl.trim()) {
      updates.baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
    }
    if (input.clearApiKey) {
      updates.encryptedApiKey = "";
      updates.apiKeyMasked = "免密钥";
    } else if (input.apiKey !== undefined && input.apiKey.trim()) {
      updates.encryptedApiKey = encryptSecret(input.apiKey.trim());
      updates.apiKeyMasked = maskApiKey(input.apiKey.trim());
    }

    if (nextIsDefault) {
      await tx
        .update(modelProviders)
        .set({ isDefault: false, updatedAt: now })
        .where(eq(modelProviders.workspaceId, existing.workspaceId));
    }

    const [saved] = await tx
      .update(modelProviders)
      .set(updates)
      .where(eq(modelProviders.id, providerId))
      .returning();

    // If this provider used to be default and was disabled/unset, promote another enabled provider.
    if (existing.isDefault && !nextIsDefault) {
      const [fallback] = await tx
        .select({ id: modelProviders.id })
        .from(modelProviders)
        .where(
          and(
            eq(modelProviders.workspaceId, existing.workspaceId),
            eq(modelProviders.enabled, true)
          )
        )
        .orderBy(asc(modelProviders.createdAt))
        .limit(1);

      if (fallback) {
        await tx
          .update(modelProviders)
          .set({ isDefault: true, updatedAt: now })
          .where(eq(modelProviders.id, fallback.id));
      }
    }

    return saved;
  });

  return mapRowToItem(updated);
}

export async function deleteModelProviderRecord(
  providerId: string
): Promise<{ workspaceId: string }> {
  const now = new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(modelProviders)
      .where(eq(modelProviders.id, providerId))
      .limit(1);

    if (!existing) {
      throw new Error("模型服务商不存在");
    }

    await tx.delete(modelProviders).where(eq(modelProviders.id, providerId));

    if (existing.isDefault) {
      const [fallback] = await tx
        .select({ id: modelProviders.id })
        .from(modelProviders)
        .where(
          and(
            eq(modelProviders.workspaceId, existing.workspaceId),
            eq(modelProviders.enabled, true)
          )
        )
        .orderBy(asc(modelProviders.createdAt))
        .limit(1);

      if (fallback) {
        await tx
          .update(modelProviders)
          .set({ isDefault: true, updatedAt: now })
          .where(eq(modelProviders.id, fallback.id));
      }
    }

    return { workspaceId: existing.workspaceId };
  });
}

export async function recordProviderTestResult(
  providerId: string,
  result: { ok: boolean; message: string; testedAt: Date }
): Promise<ModelProviderItem | null> {
  const [updated] = await db
    .update(modelProviders)
    .set({
      lastTestedAt: result.testedAt,
      lastTestStatus: result.ok ? "ok" : "error",
      lastTestMessage: result.message,
      updatedAt: result.testedAt,
    })
    .where(eq(modelProviders.id, providerId))
    .returning();

  return updated ? mapRowToItem(updated) : null;
}
