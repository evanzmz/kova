import { forgetMachineHeartbeat, publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  createRuntimeTokenRecord,
  getAgentRuntimeWithMachine,
  reapStaleAgentRuns,
  revokeRuntimeTokenRecord,
} from "@/server/domains/runtimes";
import {
  CloudSandboxNotConfiguredError,
  deterministicPodmanContainerName,
  ensureCubeVolume,
  ensurePodmanVolume,
  isPodmanSandboxRunning,
  killCubeSandbox,
  pauseCubeSandbox,
  resolveActiveSandboxDriver,
  resolveCubeSandboxEnvConfig,
  resolvePodmanSandboxEnvConfig,
  resolveSandboxIdleTimeoutSeconds,
  startOrResumeCubeSandbox,
  startOrResumePodmanSandbox,
  stopPodmanSandbox,
  toValidCubeVolumeName,
  USER_VOLUME_MOUNT_PATH,
  WORKSPACE_VOLUME_MOUNT_PATH,
  type CloudSandboxDriver,
} from "@kova/sandbox";
import { syncWorkspaceProvidersToPiAgentVolume } from "@/server/domains/providers/pi-sync";
import { hasActiveTeamThreadForTenant } from "@/server/domains/rooms/threads-repo";
import { DEFAULT_LOCAL_USER_ID, type TenantStorageContext } from "@kova/storage";
import {
  findSandboxInstanceByMachineId,
  findSandboxInstanceByTenant,
  findSandboxVolume,
  hasActiveRunsForMachine,
  listActiveSandboxInstances,
  markSandboxMachineOffline,
  touchSandboxInstanceActivityByMachine,
  updateSandboxInstanceStatus,
  upsertSandboxInstance,
  upsertSandboxVolume,
  type SandboxInstanceItem,
  type SandboxVolumeItem,
} from "./repo";

export const CLOUD_HARNESS_DISPLAY_NAME = "云端 Harness";

const REAPER_INTERVAL_MS = 30_000;

const globalSandboxState = globalThis as unknown as {
  kovaInflightEnsures?: Map<string, Promise<EnsuredCloudSandboxResult>>;
  kovaSandboxReaperTimer?: NodeJS.Timeout;
  kovaSandboxReaperRunning?: boolean;
};

function getInflightMap(): Map<string, Promise<EnsuredCloudSandboxResult>> {
  if (!globalSandboxState.kovaInflightEnsures) {
    globalSandboxState.kovaInflightEnsures = new Map();
  }
  return globalSandboxState.kovaInflightEnsures;
}

export function deterministicSandboxMachineId(workspaceId: string, userId: string): string {
  const cleanWs = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(-16);
  const cleanUser = userId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(-16);
  return `machine-sbx-${cleanWs}-${cleanUser}`;
}

export function deterministicSandboxRuntimeId(workspaceId: string, userId: string): string {
  return `rt-${deterministicSandboxMachineId(workspaceId, userId)}-pi`;
}

async function waitForMachineOnline(machineId: string, timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probeRt = await getAgentRuntimeWithMachine(`rt-${machineId}-pi`);
    if (probeRt && probeRt.machine.status === "online") {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

export interface TenantSandboxOverview {
  configured: boolean;
  provider: CloudSandboxDriver;
  apiUrl?: string;
  templateId?: string;
  volumeDriver?: string;
  idleTimeoutSeconds: number;
  instance: SandboxInstanceItem | null;
  volumes: {
    user: SandboxVolumeItem | null;
    workspace: SandboxVolumeItem | null;
  };
}

export interface EnsuredCloudSandboxResult {
  instance: SandboxInstanceItem;
  userVolume: SandboxVolumeItem;
  workspaceVolume: SandboxVolumeItem;
  machineId: string;
  runtimeId: string;
  daemonOnline: boolean;
  reused: boolean;
}

export async function getTenantSandboxOverview(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<TenantSandboxOverview> {
  ensureSandboxReaperStarted();
  const driver = resolveActiveSandboxDriver();
  const idleTimeoutSeconds = resolveSandboxIdleTimeoutSeconds();

  const [instance, userVol, workspaceVol] = await Promise.all([
    findSandboxInstanceByTenant(workspaceId, userId, driver),
    findSandboxVolume("user", userId, driver),
    findSandboxVolume("workspace", workspaceId, driver),
  ]);

  if (driver === "cubesandbox") {
    const envCfg = resolveCubeSandboxEnvConfig();
    return {
      configured: Boolean(envCfg),
      provider: "cubesandbox",
      apiUrl: envCfg?.apiUrl,
      templateId: envCfg?.templateId,
      volumeDriver: envCfg?.volumeDriver ?? "default",
      idleTimeoutSeconds,
      instance,
      volumes: { user: userVol, workspace: workspaceVol },
    };
  }

  const podmanCfg = resolvePodmanSandboxEnvConfig();
  return {
    configured: true,
    provider: "podman",
    templateId: podmanCfg.image,
    volumeDriver: "host-bind",
    idleTimeoutSeconds,
    instance,
    volumes: { user: userVol, workspace: workspaceVol },
  };
}

/**
 * Ensures a tenant's Cloud Harness Sandbox is awake and registered via `kova-runtime`.
 * - Deduplicates concurrent wakeups for the same `(workspaceId, userId)`.
 * - Reuses a live hot sandbox immediately and refreshes its sliding idle TTL.
 * - On cold start, boots either a local Podman container or CubeSandbox MicroVM on demand.
 */
export async function ensureTenantCloudSandbox(params: {
  tenant: TenantStorageContext;
  waitForDaemonMs?: number;
}): Promise<EnsuredCloudSandboxResult> {
  ensureSandboxReaperStarted();
  const driver = resolveActiveSandboxDriver();
  const { workspaceId, userId } = params.tenant;
  const dedupKey = `${driver}:${workspaceId}:${userId}`;
  const inflight = getInflightMap();
  const existingPromise = inflight.get(dedupKey);
  if (existingPromise) {
    return existingPromise;
  }

  const work = runEnsureTenantCloudSandbox(driver, params).finally(() => {
    inflight.delete(dedupKey);
  });
  inflight.set(dedupKey, work);
  return work;
}

async function runEnsureTenantCloudSandbox(
  driver: CloudSandboxDriver,
  params: {
    tenant: TenantStorageContext;
    waitForDaemonMs?: number;
  }
): Promise<EnsuredCloudSandboxResult> {
  const { workspaceId, userId } = params.tenant;
  const machineId = deterministicSandboxMachineId(workspaceId, userId);
  const runtimeId = `rt-${machineId}-pi`;

  const [existingUserVol, existingWsVol, existingInstance] = await Promise.all([
    findSandboxVolume("user", userId, driver),
    findSandboxVolume("workspace", workspaceId, driver),
    findSandboxInstanceByTenant(workspaceId, userId, driver),
  ]);

  // Fast path: if sandbox is marked running AND its `kova-runtime` heartbeat is alive, reuse immediately!
  if (existingInstance?.status === "running" && existingUserVol && existingWsVol) {
    const liveRuntime = await getAgentRuntimeWithMachine(runtimeId);
    const containerAlive =
      driver === "podman" ? await isPodmanSandboxRunning(existingInstance.externalSandboxId) : true;
    if (liveRuntime && liveRuntime.machine.status === "online" && containerAlive) {
      await touchSandboxInstanceActivityByMachine(machineId);
      return {
        instance: { ...existingInstance, lastActiveAt: new Date().toISOString() },
        userVolume: existingUserVol,
        workspaceVolume: existingWsVol,
        machineId,
        runtimeId,
        daemonOnline: true,
        reused: true,
      };
    }
  }

  // Mark starting so UI immediately shows "启动中"
  const placeholderExternalId =
    existingInstance?.externalSandboxId ||
    (driver === "podman"
      ? deterministicPodmanContainerName(workspaceId, userId)
      : `pending-${workspaceId}-${userId}`);

  const startingRecord = await upsertSandboxInstance({
    workspaceId,
    userId,
    provider: driver,
    externalSandboxId: placeholderExternalId,
    templateId:
      driver === "podman"
        ? resolvePodmanSandboxEnvConfig().image
        : resolveCubeSandboxEnvConfig()?.templateId,
    machineId: existingInstance?.machineId ?? null,
    status: "starting",
    lastError: null,
  });

  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId,
    machineId,
    userId,
  });

  try {
    await syncWorkspaceProvidersToPiAgentVolume(workspaceId, userId).catch((err) => {
      console.warn(
        "[kova-sandbox] Pre-boot provider sync failed:",
        err instanceof Error ? err.message : String(err)
      );
    });

    if (driver === "podman") {
      return await ensurePodmanTenantSandbox({
        workspaceId,
        userId,
        machineId,
        runtimeId,
        existingInstance,
        waitForDaemonMs: params.waitForDaemonMs,
      });
    }

    return await ensureCubeTenantSandbox({
      workspaceId,
      userId,
      machineId,
      runtimeId,
      existingInstance,
      existingUserVol,
      existingWsVol,
      waitForDaemonMs: params.waitForDaemonMs,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "启动云端 Harness 沙箱失败";
    await updateSandboxInstanceStatus(startingRecord.id, "error", message);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId,
      machineId,
      userId,
    });
    throw error;
  }
}

async function ensurePodmanTenantSandbox(input: {
  workspaceId: string;
  userId: string;
  machineId: string;
  runtimeId: string;
  existingInstance: SandboxInstanceItem | null;
  waitForDaemonMs?: number;
}): Promise<EnsuredCloudSandboxResult> {
  const { workspaceId, userId, machineId, runtimeId, existingInstance } = input;
  const podmanCfg = resolvePodmanSandboxEnvConfig();
  const containerName = deterministicPodmanContainerName(workspaceId, userId);

  const [ensuredUserVol, ensuredWsVol] = await Promise.all([
    ensurePodmanVolume("user", userId),
    ensurePodmanVolume("workspace", workspaceId),
  ]);

  const [savedUserVol, savedWsVol] = await Promise.all([
    upsertSandboxVolume({
      scopeType: "user",
      scopeId: userId,
      provider: "podman",
      externalVolumeId: ensuredUserVol.externalVolumeId,
      volumeName: ensuredUserVol.volumeName,
      driver: "host-bind",
      mountPath: USER_VOLUME_MOUNT_PATH,
    }),
    upsertSandboxVolume({
      scopeType: "workspace",
      scopeId: workspaceId,
      provider: "podman",
      externalVolumeId: ensuredWsVol.externalVolumeId,
      volumeName: ensuredWsVol.volumeName,
      driver: "host-bind",
      mountPath: WORKSPACE_VOLUME_MOUNT_PATH,
    }),
  ]);

  const alreadyRunning = await isPodmanSandboxRunning(containerName);
  let rawToken: string | undefined;
  let tokenId = existingInstance?.tokenId;

  if (!alreadyRunning || !tokenId) {
    // Rotate cleanly so expired/stopped sandbox tokens don't pile up in settings
    if (existingInstance?.tokenId) {
      await revokeRuntimeTokenRecord(existingInstance.tokenId).catch(() => {});
    }
    const minted = await createRuntimeTokenRecord(workspaceId, `${CLOUD_HARNESS_DISPLAY_NAME}`);
    rawToken = minted.rawToken;
    tokenId = minted.token.id;
  }

  const started = await startOrResumePodmanSandbox({
    existingSandboxId: containerName,
    userVolumeId: savedUserVol.externalVolumeId,
    workspaceVolumeId: savedWsVol.externalVolumeId,
    runtimeBridge: {
      serverUrl: podmanCfg.serverUrl,
      rawToken,
      machineId,
      machineName: CLOUD_HARNESS_DISPLAY_NAME,
    },
    metadata: {
      kovaWorkspaceId: workspaceId,
      kovaUserId: userId,
    },
  });

  const daemonOnline = await waitForMachineOnline(machineId, input.waitForDaemonMs ?? 15_000);
  if (!daemonOnline) {
    throw new Error("云端 Harness 沙箱容器已启动，但 kova-runtime 在 15 秒内未完成注册");
  }

  const savedInstance = await upsertSandboxInstance({
    workspaceId,
    userId,
    provider: "podman",
    externalSandboxId: started.externalSandboxId,
    templateId: started.templateId,
    machineId,
    tokenId: tokenId ?? null,
    userVolumeId: savedUserVol.id,
    workspaceVolumeId: savedWsVol.id,
    status: "running",
    lastError: null,
  });

  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId,
    machineId,
    userId,
  });

  return {
    instance: savedInstance,
    userVolume: savedUserVol,
    workspaceVolume: savedWsVol,
    machineId,
    runtimeId,
    daemonOnline,
    reused: started.reused,
  };
}

async function ensureCubeTenantSandbox(input: {
  workspaceId: string;
  userId: string;
  machineId: string;
  runtimeId: string;
  existingInstance: SandboxInstanceItem | null;
  existingUserVol: SandboxVolumeItem | null;
  existingWsVol: SandboxVolumeItem | null;
  waitForDaemonMs?: number;
}): Promise<EnsuredCloudSandboxResult> {
  const envCfg = resolveCubeSandboxEnvConfig();
  if (!envCfg) {
    throw new CloudSandboxNotConfiguredError();
  }

  const {
    workspaceId,
    userId,
    machineId,
    runtimeId,
    existingInstance,
    existingUserVol,
    existingWsVol,
  } = input;

  const [ensuredUserVol, ensuredWsVol] = await Promise.all([
    ensureCubeVolume({
      existingVolumeId: existingUserVol?.externalVolumeId,
      volumeName: toValidCubeVolumeName("kova-user", userId),
      driver: envCfg.volumeDriver,
    }),
    ensureCubeVolume({
      existingVolumeId: existingWsVol?.externalVolumeId,
      volumeName: toValidCubeVolumeName("kova-ws", workspaceId),
      driver: envCfg.volumeDriver,
    }),
  ]);

  const [savedUserVol, savedWsVol] = await Promise.all([
    upsertSandboxVolume({
      scopeType: "user",
      scopeId: userId,
      provider: "cubesandbox",
      externalVolumeId: ensuredUserVol.externalVolumeId,
      volumeName: ensuredUserVol.volumeName,
      driver: envCfg.volumeDriver,
      mountPath: USER_VOLUME_MOUNT_PATH,
    }),
    upsertSandboxVolume({
      scopeType: "workspace",
      scopeId: workspaceId,
      provider: "cubesandbox",
      externalVolumeId: ensuredWsVol.externalVolumeId,
      volumeName: ensuredWsVol.volumeName,
      driver: envCfg.volumeDriver,
      mountPath: WORKSPACE_VOLUME_MOUNT_PATH,
    }),
  ]);

  let rawToken: string | undefined;
  let tokenId = existingInstance?.tokenId;
  if (!existingInstance || !tokenId || existingInstance.status === "stopped") {
    if (existingInstance?.tokenId) {
      await revokeRuntimeTokenRecord(existingInstance.tokenId).catch(() => {});
    }
    const minted = await createRuntimeTokenRecord(workspaceId, CLOUD_HARNESS_DISPLAY_NAME);
    rawToken = minted.rawToken;
    tokenId = minted.token.id;
  }

  const started = await startOrResumeCubeSandbox({
    existingSandboxId:
      existingInstance && existingInstance.status !== "stopped"
        ? existingInstance.externalSandboxId
        : null,
    userVolumeId: savedUserVol.externalVolumeId,
    workspaceVolumeId: savedWsVol.externalVolumeId,
    runtimeBridge: {
      serverUrl: envCfg.controlPlaneUrl,
      rawToken,
      machineId,
      machineName: CLOUD_HARNESS_DISPLAY_NAME,
    },
    metadata: {
      kovaWorkspaceId: workspaceId,
      kovaUserId: userId,
    },
  });

  if (!started.reused && !rawToken) {
    const minted = await createRuntimeTokenRecord(workspaceId, CLOUD_HARNESS_DISPLAY_NAME);
    rawToken = minted.rawToken;
    tokenId = minted.token.id;
    await startOrResumeCubeSandbox({
      existingSandboxId: started.externalSandboxId,
      userVolumeId: savedUserVol.externalVolumeId,
      workspaceVolumeId: savedWsVol.externalVolumeId,
      runtimeBridge: {
        serverUrl: envCfg.controlPlaneUrl,
        rawToken,
        machineId,
        machineName: CLOUD_HARNESS_DISPLAY_NAME,
      },
    });
  }

  const daemonOnline = await waitForMachineOnline(machineId, input.waitForDaemonMs ?? 15_000);
  if (!daemonOnline) {
    throw new Error("CubeSandbox MicroVM 已拉起，但 kova-runtime 在 15 秒内未完成注册");
  }

  const savedInstance = await upsertSandboxInstance({
    workspaceId,
    userId,
    provider: "cubesandbox",
    externalSandboxId: started.externalSandboxId,
    templateId: started.templateId,
    machineId,
    tokenId: tokenId ?? null,
    userVolumeId: savedUserVol.id,
    workspaceVolumeId: savedWsVol.id,
    status: "running",
    lastError: null,
  });

  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId,
    machineId,
    userId,
  });

  return {
    instance: savedInstance,
    userVolume: savedUserVol,
    workspaceVolume: savedWsVol,
    machineId,
    runtimeId,
    daemonOnline,
    reused: started.reused,
  };
}

export async function wakeCloudSandboxForMachine(machineId: string): Promise<boolean> {
  const record = await findSandboxInstanceByMachineId(machineId);
  if (!record) return false;
  const result = await ensureTenantCloudSandbox({
    tenant: {
      workspaceId: record.workspaceId,
      userId: record.userId,
    },
    waitForDaemonMs: 15_000,
  });
  return result.daemonOnline;
}

export async function touchCloudSandboxActivity(machineId: string): Promise<void> {
  await touchSandboxInstanceActivityByMachine(machineId);
}

export async function pauseTenantCloudSandbox(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<SandboxInstanceItem | null> {
  const driver = resolveActiveSandboxDriver();
  if (driver === "podman") {
    return stopTenantCloudSandbox(workspaceId, userId);
  }

  const existing = await findSandboxInstanceByTenant(workspaceId, userId, driver);
  if (!existing) return null;

  await pauseCubeSandbox(existing.externalSandboxId);
  if (existing.machineId) {
    await forgetMachineHeartbeat(existing.machineId);
    await markSandboxMachineOffline(existing.machineId);
  }
  const updated = await updateSandboxInstanceStatus(existing.id, "paused");
  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId,
    machineId: existing.machineId,
    userId,
  });
  return updated;
}

export async function stopTenantCloudSandbox(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<SandboxInstanceItem | null> {
  const driver = resolveActiveSandboxDriver();
  const existing = await findSandboxInstanceByTenant(workspaceId, userId, driver);
  if (!existing) return null;

  if (driver === "podman") {
    await stopPodmanSandbox(existing.externalSandboxId);
  } else {
    await killCubeSandbox(existing.externalSandboxId);
  }

  if (existing.tokenId) {
    await revokeRuntimeTokenRecord(existing.tokenId).catch(() => {});
  }
  if (existing.machineId) {
    await forgetMachineHeartbeat(existing.machineId);
    await markSandboxMachineOffline(existing.machineId);
  }

  const updated = await updateSandboxInstanceStatus(existing.id, "stopped");
  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId,
    machineId: existing.machineId,
    userId,
  });
  return updated;
}

/**
 * Background Idle Reaper: releases any running Cloud Harness sandbox whose `lastActiveAt`
 * exceeded `KOVA_SANDBOX_IDLE_TTL_SECONDS` (default 900s / 15 min) and has no active runs.
 */
export async function reapIdleCloudSandboxes(): Promise<{
  released: string[];
  reconciled: string[];
}> {
  const released: string[] = [];
  const reconciled: string[] = [];

  const activeInstances = await listActiveSandboxInstances();
  if (activeInstances.length === 0) {
    return { released, reconciled };
  }

  const idleTtlMs = resolveSandboxIdleTimeoutSeconds() * 1000;
  const nowMs = Date.now();

  for (const inst of activeInstances) {
    // Reconcile orphaned Podman container that died externally
    if (inst.provider === "podman" && inst.status === "running") {
      const alive = await isPodmanSandboxRunning(inst.externalSandboxId);
      if (!alive) {
        if (inst.machineId) {
          await forgetMachineHeartbeat(inst.machineId);
          await markSandboxMachineOffline(inst.machineId);
        }
        await updateSandboxInstanceStatus(inst.id, "stopped");
        await publishWorkbenchEvent({
          type: "runtimes_changed",
          workspaceId: inst.workspaceId,
          machineId: inst.machineId,
          userId: inst.userId,
        });
        reconciled.push(inst.externalSandboxId);
        continue;
      }
    }

    if (inst.status !== "running") continue;

    const lastActiveMs = new Date(inst.lastActiveAt).getTime();
    if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs < idleTtlMs) {
      continue;
    }

    // Never release while a prompt or an active Agent Team is running for this tenant
    if (
      (inst.machineId && (await hasActiveRunsForMachine(inst.machineId))) ||
      (await hasActiveTeamThreadForTenant(inst.workspaceId, inst.userId))
    ) {
      if (inst.machineId) {
        await touchSandboxInstanceActivityByMachine(inst.machineId);
      }
      continue;
    }

    console.info(
      `[kova-sandbox-reaper] Releasing idle ${inst.provider} sandbox ${inst.externalSandboxId} (idle ${Math.round((nowMs - lastActiveMs) / 1000)}s)`
    );

    if (inst.provider === "podman") {
      await stopPodmanSandbox(inst.externalSandboxId).catch(() => {});
    } else if (process.env.CUBE_IDLE_ACTION?.trim().toLowerCase() === "pause") {
      await pauseCubeSandbox(inst.externalSandboxId).catch(() => {});
    } else {
      await killCubeSandbox(inst.externalSandboxId).catch(() => {});
    }

    if (inst.tokenId) {
      await revokeRuntimeTokenRecord(inst.tokenId).catch(() => {});
    }
    if (inst.machineId) {
      await forgetMachineHeartbeat(inst.machineId);
      await markSandboxMachineOffline(inst.machineId);
    }

    const nextStatus =
      inst.provider === "cubesandbox" &&
      process.env.CUBE_IDLE_ACTION?.trim().toLowerCase() === "pause"
        ? "paused"
        : "stopped";

    await updateSandboxInstanceStatus(inst.id, nextStatus);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId: inst.workspaceId,
      machineId: inst.machineId,
      userId: inst.userId,
    });
    released.push(inst.externalSandboxId);
  }

  return { released, reconciled };
}

export function ensureSandboxReaperStarted(): void {
  if (globalSandboxState.kovaSandboxReaperTimer) return;

  const timer = setInterval(() => {
    if (globalSandboxState.kovaSandboxReaperRunning) return;
    globalSandboxState.kovaSandboxReaperRunning = true;
    void Promise.all([
      reapIdleCloudSandboxes().catch((error) => {
        console.warn("[kova-sandbox-reaper] Sandbox scan failed:", error);
      }),
      reapStaleAgentRuns().catch((error) => {
        console.warn("[kova-sandbox-reaper] Stale run scan failed:", error);
      }),
    ]).finally(() => {
      globalSandboxState.kovaSandboxReaperRunning = false;
    });
  }, REAPER_INTERVAL_MS);

  timer.unref();
  globalSandboxState.kovaSandboxReaperTimer = timer;
}
