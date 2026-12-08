import { requireWorkspacePermission, type AuthContext } from "@/server/domains/auth/guard";
import { AuthError } from "@/server/domains/auth/session";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import type {
  CreateModelProviderInput,
  DiscoverProviderModelsInput,
  DiscoverProviderModelsResult,
  ModelProviderItem,
  ProviderTestResult,
  TestDraftProviderInput,
  UpdateModelProviderInput,
  WorkspaceRole,
} from "@kova/protocol";
import type { PiRuntimeInfo } from "@/types/workbench";
import {
  createModelProviderRecord,
  deleteModelProviderRecord,
  getDecryptedProviderById,
  getProviderMeta,
  listDecryptedEnabledProviders,
  listModelProviders,
  listModelProvidersForViewer,
  recordProviderTestResult,
  updateModelProviderRecord,
} from "./repo";
import {
  discoverProviderModels,
  testModelProviderConnection,
  type ProviderConnectionInput,
} from "./tester";
import { syncWorkspaceProvidersToPiAgentVolume } from "./pi-sync";

export { getProviderMeta, getProviderWorkspaceId } from "./repo";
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
 * Resolves all enabled DB-stored model providers visible to `(workspaceId, userId)`,
 * plus the effective selected model (honoring an optional per-turn override, with
 * personal default taking priority over workspace default).
 */
export async function resolveWorkspacePiExecutionConfig(
  workspaceId: string,
  override?: { providerId?: string; modelId?: string } | null,
  userId?: string
): Promise<ResolvedWorkspacePiExecutionConfig> {
  const records = await listDecryptedEnabledProviders(workspaceId, userId);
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

  let chosen =
    records.find(
      (rec) => rec.item.scope === "user" && rec.item.isDefault && rec.item.models.length > 0
    ) ??
    records.find(
      (rec) => rec.item.scope === "workspace" && rec.item.isDefault && rec.item.models.length > 0
    );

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
 * Personal default model takes priority over workspace default when configured by the user.
 */
export async function getWorkspacePiRuntimeInfo(
  workspaceId?: string,
  userId?: string
): Promise<PiRuntimeInfo> {
  const items = await listModelProviders(workspaceId, { userId });
  const enabled = items.filter((item) => item.enabled && item.models.length > 0);
  const active =
    enabled.find((item) => item.scope === "user" && item.isDefault) ??
    enabled.find((item) => item.scope === "workspace" && item.isDefault) ??
    enabled[0] ??
    null;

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

export async function getModelProvidersForViewer(params: {
  workspaceIds: string[];
  rolesByWorkspace: Record<string, WorkspaceRole>;
  userId: string;
}): Promise<ModelProviderItem[]> {
  return listModelProvidersForViewer(params);
}

export async function requireProviderManageAccess(
  ctx: AuthContext,
  providerId: string,
  expectedWorkspaceId?: string
): Promise<{
  id: string;
  workspaceId: string;
  scope: "workspace" | "user";
  ownerUserId: string | null;
}> {
  const meta = await getProviderMeta(providerId);
  if (!meta || (expectedWorkspaceId && meta.workspaceId !== expectedWorkspaceId)) {
    throw new AuthError("模型服务商不存在", 404);
  }
  if (meta.scope === "workspace") {
    requireWorkspacePermission(
      ctx,
      meta.workspaceId,
      "provider:manage_workspace",
      "仅工作区所有者或管理员可管理工作区模型服务商"
    );
  } else {
    requireWorkspacePermission(ctx, meta.workspaceId, "provider:manage_own");
    if (!meta.ownerUserId || meta.ownerUserId !== ctx.user.id) {
      throw new AuthError("仅可管理自己创建的个人模型服务商", 403);
    }
  }
  return meta;
}

export async function getModelProvidersForWorkspace(
  workspaceId?: string
): Promise<ModelProviderItem[]> {
  return listModelProviders(workspaceId);
}

export async function createModelProvider(
  input: CreateModelProviderInput & { ownerUserId?: string | null },
  userId?: string
): Promise<ModelProviderItem> {
  const created = await createModelProviderRecord(input);
  await syncWorkspaceProvidersToPiAgentVolume(
    created.workspaceId,
    created.ownerUserId ?? userId
  ).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after create:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: created.workspaceId,
    scope: created.scope,
    ownerUserId: created.ownerUserId ?? undefined,
  });
  return created;
}

export async function updateModelProvider(
  providerId: string,
  input: UpdateModelProviderInput,
  userId?: string
): Promise<ModelProviderItem> {
  const updated = await updateModelProviderRecord(providerId, input);
  await syncWorkspaceProvidersToPiAgentVolume(
    updated.workspaceId,
    updated.ownerUserId ?? userId
  ).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after update:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: updated.workspaceId,
    scope: updated.scope,
    ownerUserId: updated.ownerUserId ?? undefined,
  });
  return updated;
}

export async function deleteModelProvider(
  providerId: string,
  userId?: string
): Promise<{ workspaceId: string }> {
  const deleted = await deleteModelProviderRecord(providerId);
  await syncWorkspaceProvidersToPiAgentVolume(
    deleted.workspaceId,
    deleted.ownerUserId ?? userId
  ).catch((err) => {
    console.warn(
      "[kova-provider-sync] Failed to sync after delete:",
      err instanceof Error ? err.message : String(err)
    );
  });
  await publishWorkbenchEvent({
    type: "providers_changed",
    workspaceId: deleted.workspaceId,
    scope: deleted.scope,
    ownerUserId: deleted.ownerUserId ?? undefined,
  });
  return { workspaceId: deleted.workspaceId };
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
    scope: record.item.scope,
    ownerUserId: record.item.ownerUserId ?? undefined,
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
