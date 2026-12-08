import { publishWorkbenchEvent } from "@/server/infra/realtime";
import type {
  CreateModelProviderInput,
  DiscoverProviderModelsInput,
  DiscoverProviderModelsResult,
  ModelProviderItem,
  ProviderTestResult,
  TestDraftProviderInput,
  UpdateModelProviderInput,
} from "@kova/protocol";
import type { PiRuntimeInfo } from "@/types/workbench";
import {
  createModelProviderRecord,
  deleteModelProviderRecord,
  getDecryptedProviderById,
  listDecryptedEnabledProviders,
  listModelProviders,
  recordProviderTestResult,
  updateModelProviderRecord,
} from "./repo";
import {
  discoverProviderModels,
  testModelProviderConnection,
  type ProviderConnectionInput,
} from "./tester";
import { syncWorkspaceProvidersToPiAgentVolume } from "./pi-sync";

export { getProviderWorkspaceId } from "./repo";
export { syncWorkspaceProvidersToPiAgentVolume } from "./pi-sync";

export const SANDBOX_PI_AGENT_DIR = "/kova/user/.pi-agent";

export interface ResolvedWorkspacePiExecutionConfig {
  providers: ProviderConnectionInput[];
  selectedModel: {
    providerId: string;
    providerKey: string;
    providerName: string;
    modelId: string;
    modelName: string;
  } | null;
}

/**
 * Resolves all enabled DB-stored model providers for a workspace,
 * plus the effective selected model (honoring an optional per-turn override if provided).
 */
export async function resolveWorkspacePiExecutionConfig(
  workspaceId: string,
  override?: { providerId?: string; modelId?: string } | null
): Promise<ResolvedWorkspacePiExecutionConfig> {
  const records = await listDecryptedEnabledProviders(workspaceId);
  if (records.length === 0) {
    return { providers: [], selectedModel: null };
  }

  const providers: ProviderConnectionInput[] = records
    .filter((rec) => rec.item.models.length > 0)
    .map((rec) => ({
      providerKey: rec.item.providerKey,
      name: rec.item.name,
      preset: rec.item.preset,
      api: rec.item.api,
      baseUrl: rec.item.baseUrl,
      apiKey: rec.apiKey,
      headers: rec.item.headers,
      authHeader: rec.item.authHeader,
      compat: rec.item.compat,
      models: rec.item.models,
    }));

  if (providers.length === 0) {
    return { providers: [], selectedModel: null };
  }

  let chosen = records.find((rec) => rec.item.isDefault && rec.item.models.length > 0);
  if (override?.providerId) {
    const matched = records.find(
      (rec) => rec.item.id === override.providerId && rec.item.models.length > 0
    );
    if (matched) {
      chosen = matched;
    }
  }
  if (!chosen) {
    chosen = records.find((rec) => rec.item.models.length > 0);
  }
  if (!chosen) {
    return { providers, selectedModel: null };
  }

  const targetModelId =
    override?.modelId && chosen.item.models.some((m) => m.id === override.modelId)
      ? override.modelId
      : chosen.item.defaultModelId &&
          chosen.item.models.some((m) => m.id === chosen.item.defaultModelId)
        ? chosen.item.defaultModelId
        : chosen.item.models[0].id;

  const modelDef = chosen.item.models.find((m) => m.id === targetModelId) ?? chosen.item.models[0];

  return {
    providers,
    selectedModel: {
      providerId: chosen.item.id,
      providerKey: chosen.item.providerKey,
      providerName: chosen.item.name,
      modelId: modelDef.id,
      modelName: modelDef.name,
    },
  };
}

/**
 * Returns Pi runtime summary strictly from PostgreSQL `model_providers` (isolated from host `~/.pi/agent`).
 */
export async function getWorkspacePiRuntimeInfo(workspaceId?: string): Promise<PiRuntimeInfo> {
  const items = await listModelProviders(workspaceId);
  const enabled = items.filter((item) => item.enabled && item.models.length > 0);
  const active = enabled.find((item) => item.isDefault) ?? enabled[0] ?? null;

  if (!active) {
    return {
      provider: null,
      providerId: null,
      providerName: null,
      model: null,
      modelName: null,
      configured: false,
      agentDir: SANDBOX_PI_AGENT_DIR,
      storageBackend: "postgresql+redis",
    };
  }

  const defaultModel =
    active.models.find((m) => m.id === active.defaultModelId) ?? active.models[0];

  return {
    provider: active.providerKey,
    providerId: active.id,
    providerName: active.name,
    model: defaultModel?.id ?? null,
    modelName: defaultModel?.name ?? defaultModel?.id ?? null,
    configured: true,
    agentDir: SANDBOX_PI_AGENT_DIR,
    storageBackend: "postgresql+redis",
  };
}

export async function getModelProvidersForWorkspace(
  workspaceId?: string
): Promise<ModelProviderItem[]> {
  return listModelProviders(workspaceId);
}

export async function createModelProvider(
  input: CreateModelProviderInput,
  userId?: string
): Promise<ModelProviderItem> {
  const created = await createModelProviderRecord(input);
  await syncWorkspaceProvidersToPiAgentVolume(created.workspaceId, userId).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after create:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: created.workspaceId,
  });
  return created;
}

export async function updateModelProvider(
  providerId: string,
  input: UpdateModelProviderInput,
  userId?: string
): Promise<ModelProviderItem> {
  const updated = await updateModelProviderRecord(providerId, input);
  await syncWorkspaceProvidersToPiAgentVolume(updated.workspaceId, userId).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after update:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: updated.workspaceId,
  });
  return updated;
}

export async function deleteModelProvider(
  providerId: string,
  userId?: string
): Promise<{ workspaceId: string }> {
  const { workspaceId } = await deleteModelProviderRecord(providerId);
  await syncWorkspaceProvidersToPiAgentVolume(workspaceId, userId).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after delete:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId,
  });
  return { workspaceId };
}

export async function testSavedModelProvider(
  providerId: string,
  targetModelId?: string,
  options?: { deepCheck?: boolean }
): Promise<{ result: ProviderTestResult; provider: ModelProviderItem | null }> {
  const record = await getDecryptedProviderById(providerId);
  if (!record) {
    throw new Error("模型服务商不存在");
  }

  const modelId = targetModelId?.trim() || record.item.defaultModelId || record.item.models[0]?.id;
  const harnessResult = await testModelProviderConnection(
    {
      providerKey: record.item.providerKey,
      name: record.item.name,
      preset: record.item.preset,
      api: record.item.api,
      baseUrl: record.item.baseUrl,
      apiKey: record.apiKey,
      headers: record.item.headers,
      authHeader: record.item.authHeader,
      compat: record.item.compat,
      models: record.item.models,
    },
    modelId,
    options
  );

  const testedAt = new Date();
  const updatedProvider = await recordProviderTestResult(providerId, {
    ok: harnessResult.ok,
    message: harnessResult.message,
    testedAt,
  });

  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: record.item.workspaceId,
  });

  return {
    result: {
      ...harnessResult,
      testedAt: testedAt.toISOString(),
    },
    provider: updatedProvider,
  };
}

/**
 * Resolves the effective API key for draft operations (discover / test-draft):
 * if the user left `apiKey` empty while editing an existing provider in the same workspace,
 * safely reuse its decrypted stored key on the server without ever returning plaintext to the client.
 */
async function resolveDraftApiKey(
  workspaceId: string,
  providerId?: string,
  rawApiKey?: string
): Promise<string> {
  const explicit = (rawApiKey ?? "").trim();
  if (explicit) return explicit;
  if (!providerId?.trim()) return "";
  const saved = await getDecryptedProviderById(providerId.trim());
  if (!saved || saved.item.workspaceId !== workspaceId) return "";
  return saved.apiKey;
}

export async function testDraftModelProvider(
  input: TestDraftProviderInput
): Promise<ProviderTestResult> {
  const resolvedApiKey = await resolveDraftApiKey(
    input.workspaceId,
    input.providerId,
    input.apiKey
  );
  const res = await testModelProviderConnection(
    {
      providerKey: input.providerKey?.trim() || input.preset || "custom",
      name: input.name?.trim() || "Draft Provider",
      preset: input.preset,
      api: input.api,
      baseUrl: input.baseUrl,
      apiKey: resolvedApiKey,
      headers: input.headers,
      authHeader: input.authHeader,
      compat: input.compat,
      models: input.models,
    },
    input.targetModelId,
    { deepCheck: input.deepCheck }
  );
  return {
    ...res,
    testedAt: new Date().toISOString(),
  };
}

export async function discoverWorkspaceProviderModels(
  input: DiscoverProviderModelsInput
): Promise<DiscoverProviderModelsResult> {
  const resolvedApiKey = await resolveDraftApiKey(
    input.workspaceId,
    input.providerId,
    input.apiKey
  );
  return discoverProviderModels({
    preset: input.preset,
    api: input.api,
    baseUrl: input.baseUrl,
    apiKey: resolvedApiKey,
    headers: input.headers,
    authHeader: input.authHeader,
  });
}
