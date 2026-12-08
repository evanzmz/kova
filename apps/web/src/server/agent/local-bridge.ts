import { resolveClaudeModelId, resolveLocalReasoningEffort } from "@/lib/local-runtime-models";
import { enqueueAgentRun, getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import { getHarnessSessionRecord, getOrCreateHarnessSessionId } from "@/server/agent/sessions-repo";
import {
  resolveWorkspacePiExecutionConfig,
  syncWorkspaceProvidersToPiAgentVolume,
} from "@/server/domains/providers/service";
import {
  CLOUD_HARNESS_DISPLAY_NAME,
  ensureTenantCloudSandbox,
  touchCloudSandboxActivity,
} from "@/server/domains/sandboxes/service";
import {
  isRuntimeReasoningEffort,
  type AgentRunExecutionConfig,
  type RuntimeModelOption,
} from "@kova/protocol";
import {
  AgentRouteError,
  type AgentExecutionRequest,
  type BridgedAgentExecutionResult,
  type KovaAgentEventListener,
} from "./types";

export interface ResolvedLocalRuntimeTarget {
  runtime: {
    id: string;
    provider: string;
    displayName: string;
    defaultModel?: string;
    models?: RuntimeModelOption[];
  };
  machine: {
    id: string;
    name: string;
    kind: "local";
    status: string;
  };
}

export function makeLocalRuntimeSessionKey(scopeKey: string, runtimeId: string): string {
  return `${scopeKey}::rt:${runtimeId}`;
}

/**
 * Resolves an explicit local `@kova/runtime` machine target (never matches cloud sandboxes;
 * cloud sandboxes are routed through on-demand Cloud Harness lifecycle automatically).
 */
export async function resolveLocalRuntimeTarget(
  runtimeId?: string | null
): Promise<ResolvedLocalRuntimeTarget | null> {
  if (!runtimeId) return null;
  const loaded = await getAgentRuntimeWithMachine(runtimeId);
  if (!loaded || loaded.machine.kind !== "local") {
    return null;
  }
  return {
    runtime: {
      id: loaded.runtime.id,
      provider: loaded.runtime.provider,
      displayName: loaded.runtime.displayName,
      defaultModel: loaded.runtime.defaultModel,
      models: loaded.runtime.models,
    },
    machine: {
      id: loaded.machine.id,
      name: loaded.machine.name,
      kind: "local",
      status: loaded.machine.status,
    },
  };
}

/**
 * Dispatches an execution request to a local `@kova/runtime` daemon on the user's machine.
 */
export async function dispatchLocalBridgeAgent(
  request: AgentExecutionRequest,
  target: ResolvedLocalRuntimeTarget,
  onEvent?: KovaAgentEventListener
): Promise<BridgedAgentExecutionResult> {
  if (target.machine.status !== "online") {
    throw new AgentRouteError(
      `本地机器「${target.machine.name}」当前离线，请运行 kova-runtime connect 或切换回云端 Harness`,
      409,
      "REMOTE_RUNTIME_OFFLINE"
    );
  }

  // Isolate local CLI session pointers per runtime so local agy/codex/claude/pi never collide
  // with Cloud Kova's `kova-...` session pointer or with each other in the same room/thread.
  const harnessSessionKey = makeLocalRuntimeSessionKey(request.scopeKey, target.runtime.id);
  const rawExternalSessionId =
    request.externalSessionId?.trim() ||
    (target.runtime.provider === "pi"
      ? await getOrCreateHarnessSessionId(
          harnessSessionKey,
          request.surface,
          request.tenant.workspaceId
        )
      : (await getHarnessSessionRecord(harnessSessionKey))?.externalSessionId);

  // Non-Pi CLIs (agy / codex / claude) only accept CLI-minted session IDs on resume,
  // never Kova's synthetic `kova-...` IDs.
  const externalSessionId =
    target.runtime.provider !== "pi" && rawExternalSessionId?.startsWith("kova-")
      ? undefined
      : rawExternalSessionId;

  const executionConfig: AgentRunExecutionConfig = {
    ...(request.context.systemPrompt ? { systemPrompt: request.context.systemPrompt } : {}),
    ...(request.thinkingLevel ? { thinkingLevel: request.thinkingLevel } : {}),
    ...(request.enabledConnectorIds ? { enabledConnectorIds: request.enabledConnectorIds } : {}),
    agentId: request.agentIdentity.id,
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
  };

  const override = request.modelOverride;
  const isClaude = target.runtime.provider === "claude";
  if (override?.runtimeId === target.runtime.id) {
    const requestedModelId = typeof override.modelId === "string" ? override.modelId.trim() : "";
    const modelId = isClaude
      ? resolveClaudeModelId(requestedModelId, target.runtime.models)
      : requestedModelId;
    if (modelId && modelId.length <= 200) executionConfig.modelId = modelId;
    if (override.reasoningEffort !== undefined) {
      const effectiveModelId = executionConfig.modelId ?? target.runtime.defaultModel;
      const model = target.runtime.models?.find((option) => option.id === effectiveModelId);
      const effort = isRuntimeReasoningEffort(override.reasoningEffort)
        ? resolveLocalReasoningEffort(override.reasoningEffort, model)
        : undefined;
      if (
        (target.runtime.provider !== "codex" && target.runtime.provider !== "claude") ||
        !model ||
        effort === undefined
      ) {
        throw new AgentRouteError(
          "本地模型不支持所选思考强度，请重新选择或切换为自动",
          400,
          "UNSUPPORTED_LOCAL_REASONING_EFFORT"
        );
      }
      if (effort !== null) {
        if (target.runtime.provider === "codex") executionConfig.modelId = model.id;
        executionConfig.reasoningEffort = effort;
      }
    }
  } else if (!isClaude && !override?.runtimeId && override?.modelId) {
    const resolved = await resolveWorkspacePiExecutionConfig(request.tenant.workspaceId, override);
    if (resolved.selectedModel) {
      executionConfig.modelProvider = resolved.selectedModel.providerKey;
      executionConfig.modelId = resolved.selectedModel.modelId;
    } else {
      executionConfig.modelId = override.modelId;
    }
  }

  const modelLabel = `${executionConfig.modelId ?? target.runtime.provider} · ${target.machine.name}`;
  const queued = await enqueueAgentRun({
    workspaceId: request.tenant.workspaceId,
    userId: request.tenant.userId,
    machineId: target.machine.id,
    runtimeId: target.runtime.id,
    scopeType: request.surface,
    scopeId: request.scopeId,
    taskId: request.taskId,
    triggerMessageId: request.triggerMessageId,
    prompt: request.context.prompt,
    executionConfig,
    externalSessionId,
  });

  onEvent?.({
    type: "run_queued",
    runId: queued.id,
    mode: "local_bridge",
    machineId: target.machine.id,
    runtimeId: target.runtime.id,
    agentName: target.runtime.displayName,
    agentHandle: target.runtime.provider,
    modelLabel,
    externalSessionId,
  });

  onEvent?.({
    type: "agent_start",
    runId: queued.id,
    mode: "local_bridge",
    agentName: target.runtime.displayName,
    agentHandle: target.runtime.provider,
    modelLabel,
  });

  return {
    mode: "local_bridge",
    runId: queued.id,
    machineId: target.machine.id,
    runtimeId: target.runtime.id,
    agentName: target.runtime.displayName,
    agentHandle: target.runtime.provider,
    modelLabel,
    externalSessionId,
  };
}

/**
 * Dispatches an execution request to the tenant's Cloud Harness Sandbox (Podman / CubeSandbox):
 * 1. Emits immediate waking status while ensuring the sandbox is up (0ms when already warm, ~1-3s cold start).
 * 2. Resolves the lightweight PostgreSQL `harness_sessions` pointer (`externalSessionId`).
 * 3. Enqueues the run for the sandbox's built-in `kova-runtime` daemon and refreshes idle TTL.
 */
export async function dispatchCloudSandboxAgent(
  request: AgentExecutionRequest,
  onEvent?: KovaAgentEventListener
): Promise<BridgedAgentExecutionResult> {
  onEvent?.({
    type: "agent_start",
    runId: "waking",
    mode: "cloud_sandbox",
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
    modelLabel: "正在唤醒云端 Harness 沙箱…",
  });

  // Sync workspace model providers into `/kova/user/.pi-agent/` before waking/running Pi
  await syncWorkspaceProvidersToPiAgentVolume(
    request.tenant.workspaceId,
    request.tenant.userId
  ).catch((err) => {
    console.warn(
      "[kova-agent] Failed to sync model providers to sandbox volume:",
      err instanceof Error ? err.message : String(err)
    );
  });

  const resolvedPiConfig = await resolveWorkspacePiExecutionConfig(
    request.tenant.workspaceId,
    request.modelOverride?.runtimeId ? null : request.modelOverride
  );

  const ensured = await ensureTenantCloudSandbox({
    tenant: request.tenant,
    waitForDaemonMs: 15_000,
  });

  if (!ensured.daemonOnline) {
    throw new AgentRouteError(
      "云端 Harness 沙箱启动超时，请检查本地 Podman 或 CubeSandbox 运行状态",
      503,
      "CLOUD_SANDBOX_OFFLINE"
    );
  }

  const externalSessionId =
    request.externalSessionId?.trim() ||
    (await getOrCreateHarnessSessionId(
      request.scopeKey,
      request.surface,
      request.tenant.workspaceId
    ));

  const executionConfig: AgentRunExecutionConfig = {
    ...(request.context.systemPrompt ? { systemPrompt: request.context.systemPrompt } : {}),
    ...(resolvedPiConfig.selectedModel
      ? {
          modelProvider: resolvedPiConfig.selectedModel.providerKey,
          modelId: resolvedPiConfig.selectedModel.modelId,
        }
      : {}),
    ...(request.thinkingLevel ? { thinkingLevel: request.thinkingLevel } : {}),
    ...(request.enabledConnectorIds ? { enabledConnectorIds: request.enabledConnectorIds } : {}),
    agentId: request.agentIdentity.id,
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
  };

  const modelLabel = resolvedPiConfig.selectedModel
    ? `${resolvedPiConfig.selectedModel.providerKey}/${resolvedPiConfig.selectedModel.modelId}`
    : `${CLOUD_HARNESS_DISPLAY_NAME} · Pi`;
  const queued = await enqueueAgentRun({
    workspaceId: request.tenant.workspaceId,
    userId: request.tenant.userId,
    machineId: ensured.machineId,
    runtimeId: ensured.runtimeId,
    scopeType: request.surface,
    scopeId: request.scopeId,
    taskId: request.taskId,
    triggerMessageId: request.triggerMessageId,
    prompt: request.context.prompt,
    executionConfig,
    externalSessionId,
  });

  await touchCloudSandboxActivity(ensured.machineId);

  onEvent?.({
    type: "run_queued",
    runId: queued.id,
    mode: "cloud_sandbox",
    machineId: ensured.machineId,
    runtimeId: ensured.runtimeId,
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
    modelLabel,
    externalSessionId,
  });

  onEvent?.({
    type: "agent_start",
    runId: queued.id,
    mode: "cloud_sandbox",
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
    modelLabel,
  });

  return {
    mode: "cloud_sandbox",
    runId: queued.id,
    machineId: ensured.machineId,
    runtimeId: ensured.runtimeId,
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
    modelLabel,
    externalSessionId,
  };
}
