import { buildPiModelsJsonProviderEntry } from "@kova/protocol";
import { resolveActiveSandboxDriver } from "@kova/sandbox";
import {
  DEFAULT_LOCAL_USER_ID,
  getKovaDataDir,
  getStorage,
  LocalFsStorage,
  type StorageAdapter,
  userPiAgentPrefix,
} from "@kova/storage";
import { listDecryptedEnabledProviders } from "./repo";

const MANAGED_MARKER_FILENAME = ".kova-managed.json";
const PI_MODELS_SCHEMA_URL = "https://pi.dev/schemas/models.schema.json";

interface ManagedMarkerPayload {
  managedBy: "kova";
  workspaceId: string;
  managedProviderKeys: string[];
  updatedAt: string;
}

interface PiModelsFile {
  $schema?: string;
  providers: Record<string, Record<string, unknown>>;
}

interface PiAuthFile {
  [providerKey: string]: Record<string, unknown>;
}

interface PiSettingsFile {
  defaultProvider?: string;
  defaultModel?: string;
  [key: string]: unknown;
}

function safeParseJsonObject<T extends Record<string, unknown>>(raw: string | null): T {
  if (!raw) return {} as T;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Ignore malformed existing JSON and overwrite cleanly
  }
  return {} as T;
}

async function applyPiConfigToAdapter(
  adapter: StorageAdapter,
  params: {
    workspaceId: string;
    userId: string;
    enabledRecords: Awaited<ReturnType<typeof listDecryptedEnabledProviders>>;
  }
): Promise<{ syncedProviderCount: number; defaultProviderKey?: string; defaultModelId?: string }> {
  const prefix = userPiAgentPrefix(params.userId, params.workspaceId);
  await adapter.ensureDir(prefix);

  const modelsKey = `${prefix}/models.json`;
  const authKey = `${prefix}/auth.json`;
  const settingsKey = `${prefix}/settings.json`;
  const markerKey = `${prefix}/${MANAGED_MARKER_FILENAME}`;

  const [existingModelsRaw, existingAuthRaw, existingSettingsRaw, existingMarkerRaw] =
    await Promise.all([
      adapter.readText(modelsKey),
      adapter.readText(authKey),
      adapter.readText(settingsKey),
      adapter.readText(markerKey),
    ]);

  const prevMarker = safeParseJsonObject<Partial<ManagedMarkerPayload>>(existingMarkerRaw);
  const prevManagedKeys = new Set<string>(
    Array.isArray(prevMarker.managedProviderKeys)
      ? prevMarker.managedProviderKeys.filter((k): k is string => typeof k === "string")
      : []
  );

  const activeRecords = params.enabledRecords.filter((rec) => rec.item.models.length > 0);
  const existingModels = safeParseJsonObject<Partial<PiModelsFile>>(existingModelsRaw);
  const existingAuth = safeParseJsonObject<PiAuthFile>(existingAuthRaw);
  const existingSettings = safeParseJsonObject<PiSettingsFile>(existingSettingsRaw);

  const nextProviders: Record<string, Record<string, unknown>> = existingModels.providers &&
  typeof existingModels.providers === "object" &&
  !Array.isArray(existingModels.providers)
    ? { ...existingModels.providers }
    : {};
  const nextAuth: PiAuthFile = { ...existingAuth };

  // Remove stale entries previously managed by Kova
  for (const staleKey of prevManagedKeys) {
    delete nextProviders[staleKey];
    delete nextAuth[staleKey];
  }

  if (activeRecords.length === 0) {
    if (prevManagedKeys.size > 0) {
      await Promise.all([
        adapter.writeFile(
          modelsKey,
          `${JSON.stringify({ $schema: PI_MODELS_SCHEMA_URL, providers: nextProviders }, null, 2)}\n`
        ),
        adapter.writeFile(authKey, `${JSON.stringify(nextAuth, null, 2)}\n`),
        adapter.deleteFile(markerKey),
      ]);
    }
    return { syncedProviderCount: 0 };
  }

  const nextManagedKeys: string[] = [];
  for (const rec of activeRecords) {
    const key = rec.item.providerKey;
    // Pi requires a non-empty apiKey string to treat custom/local providers as authenticated.
    const effectiveApiKey =
      rec.apiKey.trim() || (rec.item.preset === "ollama" ? "ollama" : "no-key");

    nextManagedKeys.push(key);
    nextProviders[key] = buildPiModelsJsonProviderEntry({
      name: rec.item.name,
      api: rec.item.api,
      baseUrl: rec.item.baseUrl,
      apiKey: effectiveApiKey,
      headers: rec.item.headers,
      authHeader: rec.item.authHeader,
      compat: rec.item.compat,
      models: rec.item.models,
    });
    nextAuth[key] = {
      type: "api_key",
      key: effectiveApiKey,
    };
  }

  const defaultRec =
    activeRecords.find((r) => r.item.scope === "user" && r.item.isDefault) ??
    activeRecords.find((r) => r.item.scope === "workspace" && r.item.isDefault) ??
    activeRecords[0];
  const defaultModelId =
    defaultRec.item.defaultModelId &&
    defaultRec.item.models.some((m) => m.id === defaultRec.item.defaultModelId)
      ? defaultRec.item.defaultModelId
      : defaultRec.item.models[0].id;

  const nextSettings: PiSettingsFile = {
    ...existingSettings,
    defaultProvider: defaultRec.item.providerKey,
    defaultModel: defaultModelId,
  };

  const marker: ManagedMarkerPayload = {
    managedBy: "kova",
    workspaceId: params.workspaceId,
    managedProviderKeys: nextManagedKeys,
    updatedAt: new Date().toISOString(),
  };

  await Promise.all([
    adapter.writeFile(
      modelsKey,
      `${JSON.stringify({ $schema: PI_MODELS_SCHEMA_URL, providers: nextProviders }, null, 2)}\n`
    ),
    adapter.writeFile(authKey, `${JSON.stringify(nextAuth, null, 2)}\n`),
    adapter.writeFile(settingsKey, `${JSON.stringify(nextSettings, null, 2)}\n`),
    adapter.writeFile(markerKey, `${JSON.stringify(marker, null, 2)}\n`),
  ]);

  return {
    syncedProviderCount: activeRecords.length,
    defaultProviderKey: defaultRec.item.providerKey,
    defaultModelId,
  };
}

export interface PiProviderSyncResult {
  syncedProviderCount: number;
  defaultProviderKey?: string;
  defaultModelId?: string;
}

/**
 * Synchronizes the workspace's enabled PostgreSQL `model_providers` into the tenant's
 * `/kova/user/.pi-agent/` volume (`models.json`, `auth.json`, `settings.json`).
 *
 * Writes to:
 * 1. The configured `StorageAdapter` (RustFS S3 or local-fs).
 * 2. When `KOVA_SANDBOX_DRIVER=podman` and primary storage is S3, also mirrors to
 *    `LocalFsStorage(getKovaDataDir())` so Podman host bind-mounts pick up changes immediately.
 */
export async function syncWorkspaceProvidersToPiAgentVolume(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<PiProviderSyncResult> {
  const enabledRecords = await listDecryptedEnabledProviders(workspaceId, userId);
  const primaryStorage = getStorage();
  const sandboxDriver = resolveActiveSandboxDriver();

  let primaryResult: PiProviderSyncResult = { syncedProviderCount: 0 };

  if (sandboxDriver === "podman" && primaryStorage.driver === "s3") {
    const podmanLocalFs = new LocalFsStorage(getKovaDataDir());
    primaryResult = await applyPiConfigToAdapter(podmanLocalFs, {
      workspaceId,
      userId,
      enabledRecords,
    });
    await applyPiConfigToAdapter(primaryStorage, {
      workspaceId,
      userId,
      enabledRecords,
    }).catch((err) => {
      console.warn(
        "[kova-provider-sync] Mirroring .pi-agent config to S3 failed:",
        err instanceof Error ? err.message : String(err)
      );
    });
    return primaryResult;
  }

  primaryResult = await applyPiConfigToAdapter(primaryStorage, {
    workspaceId,
    userId,
    enabledRecords,
  });
  return primaryResult;
}
