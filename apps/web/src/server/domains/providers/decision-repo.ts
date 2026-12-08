import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { workspaceDecisionConfigs } from "@/db/schema";
import { decryptSecret, encryptSecret, maskApiKey } from "@/server/infra/crypto";
import {
  getSystemOnePreset,
  type DecisionModelMode,
  type LowConfidencePolicy,
  type SystemOnePresetKey,
  type UpdateWorkspaceDecisionConfigInput,
  type WorkspaceDecisionConfigItem,
} from "@kova/protocol";

export interface DecryptedWorkspaceDecisionConfig {
  item: WorkspaceDecisionConfigItem;
  systemOneApiKey: string;
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function normalizeMode(raw?: string | null): DecisionModelMode {
  return raw === "system_one" ? "system_one" : "text_llm";
}

function normalizePreset(raw?: string | null): SystemOnePresetKey {
  if (raw === "vercel-gateway" || raw === "custom") return raw;
  return "typesafe";
}

function normalizePolicy(raw?: string | null): LowConfidencePolicy {
  if (raw === "thread" || raw === "inline") return raw;
  return "fallback_text";
}

function clampThresholdPercent(raw?: number | null): number {
  if (typeof raw !== "number" || Number.isNaN(raw)) return 75;
  const pct = raw <= 1 ? Math.round(raw * 100) : Math.round(raw);
  return Math.max(50, Math.min(99, pct));
}

export function buildDefaultDecisionConfig(workspaceId: string): WorkspaceDecisionConfigItem {
  const preset = getSystemOnePreset("typesafe");
  return {
    workspaceId,
    mode: "text_llm",
    textProviderId: null,
    textModelId: null,
    systemOnePreset: preset.key,
    systemOneBaseUrl: preset.baseUrl,
    systemOneApiKeyMasked: "",
    hasSystemOneApiKey: false,
    systemOneModelId: preset.defaultModelId,
    confidenceThreshold: 0.75,
    lowConfidencePolicy: "fallback_text",
    updatedAt: new Date().toISOString(),
  };
}

function rowToItem(row: typeof workspaceDecisionConfigs.$inferSelect): WorkspaceDecisionConfigItem {
  const hasKey = Boolean(row.systemOneEncryptedApiKey && row.systemOneEncryptedApiKey.length > 0);
  return {
    workspaceId: row.workspaceId,
    mode: normalizeMode(row.mode),
    textProviderId: row.textProviderId ?? null,
    textModelId: row.textModelId ?? null,
    systemOnePreset: normalizePreset(row.systemOnePreset),
    systemOneBaseUrl: row.systemOneBaseUrl || "https://api.typesafe.ai",
    systemOneApiKeyMasked: row.systemOneApiKeyMasked ?? "",
    hasSystemOneApiKey: hasKey,
    systemOneModelId: row.systemOneModelId || "jev-latest",
    confidenceThreshold: Math.max(0.5, Math.min(0.99, (row.confidenceThreshold ?? 75) / 100)),
    lowConfidencePolicy: normalizePolicy(row.lowConfidencePolicy),
    lastTestedAt: row.lastTestedAt ? toIso(row.lastTestedAt) : undefined,
    lastTestStatus:
      row.lastTestStatus === "ok" || row.lastTestStatus === "error"
        ? row.lastTestStatus
        : undefined,
    lastTestMessage: row.lastTestMessage ?? undefined,
    updatedAt: toIso(row.updatedAt),
  };
}

export async function getWorkspaceDecisionConfig(
  workspaceId: string
): Promise<WorkspaceDecisionConfigItem> {
  const [row] = await db
    .select()
    .from(workspaceDecisionConfigs)
    .where(eq(workspaceDecisionConfigs.workspaceId, workspaceId))
    .limit(1);
  return row ? rowToItem(row) : buildDefaultDecisionConfig(workspaceId);
}

export async function getDecryptedWorkspaceDecisionConfig(
  workspaceId: string
): Promise<DecryptedWorkspaceDecisionConfig> {
  const [row] = await db
    .select()
    .from(workspaceDecisionConfigs)
    .where(eq(workspaceDecisionConfigs.workspaceId, workspaceId))
    .limit(1);
  if (!row) {
    return {
      item: buildDefaultDecisionConfig(workspaceId),
      systemOneApiKey: "",
    };
  }
  const systemOneApiKey = row.systemOneEncryptedApiKey
    ? decryptSecret(row.systemOneEncryptedApiKey)
    : "";
  return {
    item: rowToItem(row),
    systemOneApiKey,
  };
}

export async function listWorkspaceDecisionConfigs(
  workspaceIds: string[]
): Promise<Record<string, WorkspaceDecisionConfigItem>> {
  const map: Record<string, WorkspaceDecisionConfigItem> = {};
  for (const wsId of workspaceIds) {
    map[wsId] = buildDefaultDecisionConfig(wsId);
  }
  if (workspaceIds.length === 0) return map;

  const rows = await db
    .select()
    .from(workspaceDecisionConfigs)
    .where(inArray(workspaceDecisionConfigs.workspaceId, workspaceIds));
  for (const row of rows) {
    map[row.workspaceId] = rowToItem(row);
  }
  return map;
}

export async function upsertWorkspaceDecisionConfig(
  input: UpdateWorkspaceDecisionConfigInput
): Promise<WorkspaceDecisionConfigItem> {
  const workspaceId = input.workspaceId.trim();
  const [existing] = await db
    .select()
    .from(workspaceDecisionConfigs)
    .where(eq(workspaceDecisionConfigs.workspaceId, workspaceId))
    .limit(1);

  const preset = normalizePreset(input.systemOnePreset ?? existing?.systemOnePreset);
  const presetTemplate = getSystemOnePreset(preset);
  const baseUrl =
    input.systemOneBaseUrl !== undefined
      ? input.systemOneBaseUrl.trim() || presetTemplate.baseUrl
      : (existing?.systemOneBaseUrl ?? presetTemplate.baseUrl);
  const modelId =
    input.systemOneModelId !== undefined
      ? input.systemOneModelId.trim() || presetTemplate.defaultModelId
      : (existing?.systemOneModelId ?? presetTemplate.defaultModelId);

  let encryptedKey = existing?.systemOneEncryptedApiKey ?? null;
  let maskedKey = existing?.systemOneApiKeyMasked ?? null;
  if (typeof input.systemOneApiKey === "string" && input.systemOneApiKey.trim().length > 0) {
    const cleanKey = input.systemOneApiKey.trim();
    encryptedKey = encryptSecret(cleanKey);
    maskedKey = maskApiKey(cleanKey);
  }

  const nextValues = {
    workspaceId,
    mode: normalizeMode(input.mode),
    textProviderId:
      input.textProviderId !== undefined
        ? input.textProviderId?.trim() || null
        : (existing?.textProviderId ?? null),
    textModelId:
      input.textModelId !== undefined
        ? input.textModelId?.trim() || null
        : (existing?.textModelId ?? null),
    systemOnePreset: preset,
    systemOneBaseUrl: baseUrl,
    systemOneEncryptedApiKey: encryptedKey,
    systemOneApiKeyMasked: maskedKey,
    systemOneModelId: modelId,
    confidenceThreshold: clampThresholdPercent(
      input.confidenceThreshold ?? existing?.confidenceThreshold ?? 75
    ),
    lowConfidencePolicy: normalizePolicy(
      input.lowConfidencePolicy ?? existing?.lowConfidencePolicy
    ),
    updatedAt: new Date(),
  };

  const [saved] = await db
    .insert(workspaceDecisionConfigs)
    .values(nextValues)
    .onConflictDoUpdate({
      target: workspaceDecisionConfigs.workspaceId,
      set: {
        mode: nextValues.mode,
        textProviderId: nextValues.textProviderId,
        textModelId: nextValues.textModelId,
        systemOnePreset: nextValues.systemOnePreset,
        systemOneBaseUrl: nextValues.systemOneBaseUrl,
        systemOneEncryptedApiKey: nextValues.systemOneEncryptedApiKey,
        systemOneApiKeyMasked: nextValues.systemOneApiKeyMasked,
        systemOneModelId: nextValues.systemOneModelId,
        confidenceThreshold: nextValues.confidenceThreshold,
        lowConfidencePolicy: nextValues.lowConfidencePolicy,
        updatedAt: nextValues.updatedAt,
      },
    })
    .returning();

  return rowToItem(saved);
}

export async function recordDecisionTestResult(
  workspaceId: string,
  status: "ok" | "error",
  message: string
): Promise<void> {
  const now = new Date();
  await db
    .insert(workspaceDecisionConfigs)
    .values({
      workspaceId,
      lastTestedAt: now,
      lastTestStatus: status,
      lastTestMessage: message.slice(0, 400),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: workspaceDecisionConfigs.workspaceId,
      set: {
        lastTestedAt: now,
        lastTestStatus: status,
        lastTestMessage: message.slice(0, 400),
        updatedAt: now,
      },
    });
}
