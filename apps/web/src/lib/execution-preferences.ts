import type { ExecutionModelOverride, SessionExecutionPreferences } from "@kova/protocol";
import { resolveAdvertisedModelId, resolveLocalReasoningEffort } from "@/lib/local-runtime-models";
import type { RuntimeMachineItem } from "@/types/workbench";

export function getExecutionModelOverride(
  prefs: SessionExecutionPreferences | undefined,
  runtimeId?: string | null,
  fallback: ExecutionModelOverride | null = null,
  runtimeMachines?: readonly RuntimeMachineItem[]
): ExecutionModelOverride | null {
  if (runtimeId) {
    const runtime = runtimeMachines
      ?.flatMap((machine) => machine.runtimes)
      .find((option) => option.id === runtimeId);
    const savedModelId = prefs?.localModelIds?.[runtimeId] ?? undefined;
    const catalog = runtime?.models;
    const modelId = catalog ? resolveAdvertisedModelId(savedModelId, catalog) : savedModelId;
    if (catalog && savedModelId && !modelId) return null;
    let reasoningEffort = prefs?.localReasoningEfforts?.[runtimeId] ?? undefined;
    if (reasoningEffort) {
      const model = catalog?.find((option) => option.id === (modelId ?? runtime?.defaultModel));
      const options = model ?? (!modelId ? runtime?.sessionReasoning : undefined);
      reasoningEffort = runtime
        ? (resolveLocalReasoningEffort(reasoningEffort, options, runtime.provider) ?? undefined)
        : undefined;
    }
    return modelId || reasoningEffort ? { runtimeId, modelId, reasoningEffort } : null;
  }
  return prefs?.providerId && prefs.modelId
    ? { providerId: prefs.providerId, modelId: prefs.modelId }
    : fallback;
}
