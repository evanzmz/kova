import { resolveAdvertisedModelId, resolveLocalReasoningEffort } from "@/lib/local-runtime-models";
import { enqueueAgentRun, getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import {
  getOrCreateHarnessSessionId,
  resolveOrInvalidateCliSessionForCwd,
  updateHarnessSessionMeta,
} from "@/server/agent/sessions-repo";
import {
  initRoomCloudDirectory,
  resolveExecutionWorkingDirectory,
} from "@/server/agent/working-directory";
import {
  resolveWorkspacePiExecutionConfig,
  syncWorkspaceProvidersToPiAgentVolume,
} from "@/server/domains/providers/service";
import {
  CLOUD_HARNESS_DISPLAY_NAME,
  ensureTenantCloudSandbox,
  touchCloudSandboxActivity,
} from "@/server/domains/sandboxes/service";
import { filterEffectiveConnectorIdsForWorkspace } from "@/server/domains/workspaces/service";
import {
  getLocalCliSpec,
  isRuntimeReasoningEffort,
  type AgentRunExecutionConfig,
  type RuntimeModelOption,
  type RuntimeProvider,
  type RuntimeReasoningOptions,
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
    provider: RuntimeProvider;
    displayName: string;
    defaultModel?: string;
    models?: RuntimeModelOption[];
    sessionReasoning?: RuntimeReasoningOptions;
  };
  machine: {
    id: string;
    name: string;
    kind: "local";
    status: string;
    ownerUserId?: string;
    visibility?: "private" | "shared";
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
  runtimeId?: string | null,
  access?: { workspaceId: string; userId?: string }
): Promise<ResolvedLocalRuntimeTarget | null> {
  if (!runtimeId) return null;
  const loaded = await getAgentRuntimeWithMachine(runtimeId);
  if (!loaded || loaded.machine.kind !== "local") {
    return null;
  }
  if (access) {
    if (loaded.machine.workspaceId !== access.workspaceId) {
      throw new AgentRouteError("无权跨工作区调度本地机器", 403, "FORBIDDEN_RUNTIME");
    }
    if (
      loaded.machine.visibility !== "shared" &&
      loaded.machine.ownerUserId &&
      loaded.machine.ownerUserId !== access.userId
    ) {
      throw new AgentRouteError("无权使用该成员的私有本地机器", 403, "FORBIDDEN_RUNTIME");
    }
  }
  return {
    runtime: {
      id: loaded.runtime.id,
      provider: loaded.runtime.provider,
      displayName: loaded.runtime.displayName,
      defaultModel: loaded.runtime.defaultModel,
      models: loaded.runtime.models,
      sessionReasoning: loaded.runtime.sessionReasoning,
    },
    machine: {
      id: loaded.machine.id,
      name: loaded.machine.name,
      kind: "local",
      status: loaded.machine.status,
      ownerUserId: loaded.machine.ownerUserId,
      visibility: loaded.machine.visibility,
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

  const effectiveWorkingDirectory = await resolveExecutionWorkingDirectory({
    mode: "local_bridge",
    workspaceId: request.tenant.workspaceId,
    userId: request.tenant.userId,
    surface: request.surface,
    scopeId: request.scopeId,
    roomId: request.roomId,
    taskId: request.taskId,
    explicitWorkingDirectory: request.workingDirectory,
    localMachine: target.machine,
  });

  // Isolate local CLI session pointers per runtime so local agy/codex/claude/pi never collide
  // with Cloud Kova's `kova-...` session pointer or with each other in the same room/thread.
  const harnessSessionKey = makeLocalRuntimeSessionKey(request.scopeKey, target.runtime.id);
  const protocol = getLocalCliSpec(target.runtime.provider)?.protocol;
  const rawExternalSessionId =
    request.externalSessionId?.trim() ||
    (protocol === "pi"
      ? await getOrCreateHarnessSessionId(
          harnessSessionKey,
          request.surface,
          request.tenant.workspaceId,
          effectiveWorkingDirectory
        )
      : await resolveOrInvalidateCliSessionForCwd(harnessSessionKey, effectiveWorkingDirectory));

  // Non-Pi CLIs (agy / codex / claude) only accept CLI-minted session IDs on resume,
  // never Kova's synthetic `kova-...` IDs.
  const externalSessionId =
    protocol !== "pi" && rawExternalSessionId?.startsWith("kova-")
      ? undefined
      : rawExternalSessionId;

  const effectiveConnectorIds = await filterEffectiveConnectorIdsForWorkspace({
    workspaceId: request.tenant.workspaceId,
    surface: request.surface,
    requestedIds: request.enabledConnectorIds,
  });

  const catalog = target.runtime.models;
  const executionConfig: AgentRunExecutionConfig = {
    cwd: effectiveWorkingDirectory,
    ...(request.roomId ? { roomId: request.roomId } : {}),
    ...(request.context.systemPrompt ? { systemPrompt: request.context.systemPrompt } : {}),
    ...(!catalog?.length &&
    !target.runtime.sessionReasoning?.reasoningEfforts?.length &&
    request.thinkingLevel
      ? { thinkingLevel: request.thinkingLevel }
      : {}),
    enabledConnectorIds: effectiveConnectorIds,
    agentId: request.agentIdentity.id,
    agentName: request.agentIdentity.name,
    agentHandle: request.agentIdentity.handle,
  };

  const override = request.modelOverride;
  const isClaude = protocol === "claude";
  if (override?.runtimeId === target.runtime.id) {
    const requestedModelId = typeof override.modelId === "string" ? override.modelId.trim() : "";
    const modelId = catalog
      ? resolveAdvertisedModelId(requestedModelId, catalog)
      : requestedModelId;
    if (catalog && requestedModelId && !modelId) {
      throw new AgentRouteError(
        "本地 CLI 未报告此模型，请重新选择",
        400,
        "UNSUPPORTED_LOCAL_MODEL"
      );
    }
    let effectiveModelId = modelId;
    if (override.reasoningEffort !== undefined) {
      const model = catalog?.find(
        (option) => option.id === (modelId || target.runtime.defaultModel)
      );
      const options = model ?? (!modelId ? target.runtime.sessionReasoning : undefined);
      const effort = isRuntimeReasoningEffort(override.reasoningEffort)
        ? resolveLocalReasoningEffort(override.reasoningEffort, options, target.runtime.provider)
        : undefined;
      if (effort === undefined) {
        throw new AgentRouteError(
          "本地模型不支持所选思考强度，请重新选择或切换为自动",
          400,
          "UNSUPPORTED_LOCAL_REASONING_EFFORT"
        );
      }
      if (effort !== null) {
        if (model && (!isClaude || modelId)) effectiveModelId = model.id;
        executionConfig.reasoningEffort = effort;
      }
    }
    if (effectiveModelId && effectiveModelId.length <= 200) {
      if (protocol === "pi" && catalog) {
        const delimiter = effectiveModelId.indexOf("/");
        if (delimiter > 0 && delimiter < effectiveModelId.length - 1) {
          executionConfig.modelProvider = effectiveModelId.slice(0, delimiter);
          executionConfig.modelId = effectiveModelId.slice(delimiter + 1);
        } else {
          executionConfig.modelId = effectiveModelId;
        }
      } else {
        executionConfig.modelId = effectiveModelId;
      }
    }
  } else if (!isClaude && !override?.runtimeId && override?.modelId) {
    const resolved = await resolveWorkspacePiExecutionConfig(
      request.tenant.workspaceId,
      override,
      request.tenant.userId
    );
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
    workingDirectory: effectiveWorkingDirectory,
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
    request.modelOverride?.runtimeId ? null : request.modelOverride,
    request.tenant.userId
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

  const effectiveWorkingDirectory = await resolveExecutionWorkingDirectory({
    mode: "cloud_sandbox",
    workspaceId: request.tenant.workspaceId,
    userId: request.tenant.userId,
    surface: request.surface,
    scopeId: request.scopeId,
    roomId: request.roomId,
    taskId: request.taskId,
    explicitWorkingDirectory: request.workingDirectory,
  });

  if (request.roomId) {
    await initRoomCloudDirectory(request.tenant.workspaceId, request.roomId);
  }

  const externalSessionId =
    request.externalSessionId?.trim() ||
    (await getOrCreateHarnessSessionId(
      request.scopeKey,
      request.surface,
      request.tenant.workspaceId,
      effectiveWorkingDirectory
    ));

  if (request.externalSessionId?.trim()) {
    await updateHarnessSessionMeta(request.scopeKey, {
      externalSessionId: request.externalSessionId.trim(),
      workingDirectory: effectiveWorkingDirectory,
      scopeType: request.surface,
      workspaceId: request.tenant.workspaceId,
    });
  }

  const effectiveConnectorIds = await filterEffectiveConnectorIdsForWorkspace({
    workspaceId: request.tenant.workspaceId,
    surface: request.surface,
    requestedIds: request.enabledConnectorIds,
  });

  const executionConfig: AgentRunExecutionConfig = {
    cwd: effectiveWorkingDirectory,
    ...(request.roomId ? { roomId: request.roomId } : {}),
    ...(request.context.systemPrompt ? { systemPrompt: request.context.systemPrompt } : {}),
    ...(resolvedPiConfig.selectedModel
      ? {
          modelProvider: resolvedPiConfig.selectedModel.providerKey,
          modelId: resolvedPiConfig.selectedModel.modelId,
        }
      : {}),
    ...(request.thinkingLevel ? { thinkingLevel: request.thinkingLevel } : {}),
    enabledConnectorIds: effectiveConnectorIds,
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
    workingDirectory: effectiveWorkingDirectory,
  };
}
