import type { ExecutionModelOverride, SessionExecutionPreferences } from "@kova/protocol";
import { resolveClaudeModelId, resolveLocalReasoningEffort } from "@/lib/local-runtime-models";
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
    const modelId =
      runtime?.provider === "claude"
        ? resolveClaudeModelId(savedModelId, runtime.models)
        : savedModelId;
    let reasoningEffort = prefs?.localReasoningEfforts?.[runtimeId] ?? undefined;
    if (reasoningEffort && (runtime?.provider === "codex" || runtime?.provider === "claude")) {
      const model = runtime.models?.find(
        (option) => option.id === (modelId ?? runtime.defaultModel)
      );
      reasoningEffort = resolveLocalReasoningEffort(reasoningEffort, model) ?? undefined;
    }
    return modelId || reasoningEffort ? { runtimeId, modelId, reasoningEffort } : null;
  }
  return prefs?.providerId && prefs.modelId
    ? { providerId: prefs.providerId, modelId: prefs.modelId }
    : fallback;
}
