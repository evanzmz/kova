import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getKovaDataDir, sanitizeTenantSegment } from "@kova/storage";
import {
  resolveSandboxIdleTimeoutSeconds,
  resolveSandboxPiAgentDir,
  SANDBOX_PI_SESSION_DIR,
  SANDBOX_WORK_DIR,
  USER_VOLUME_MOUNT_PATH,
  WORKSPACE_VOLUME_MOUNT_PATH,
  type EnsureSandboxVolumeOutput,
  type PodmanSandboxEnvConfig,
  type StartOrResumeSandboxInput,
  type StartOrResumeSandboxOutput,
} from "../types";

const execFileAsync = promisify(execFile);

/**
 * Config files synced from host `~/.pi/agent/` into each sandbox's mounted `/kova/user/.pi-agent/`.
 * Intentionally excludes host `sessions/`, `extensions/`, `skills/`, `bin/`, and `npm/`
 * so the sandbox remains clean and isolated while inheriting default model credentials.
 */
const DEFAULT_HOST_PI_CONFIG_FILES = [
  "auth.json",
  "settings.json",
  "models.json",
  "models-store.json",
] as const;

export function resolvePodmanSandboxEnvConfig(): PodmanSandboxEnvConfig {
  return {
    binary: process.env.KOVA_PODMAN_BIN?.trim() || "podman",
    image: process.env.KOVA_PODMAN_IMAGE?.trim() || "localhost/kova-sandbox-template:latest",
    serverUrl: process.env.KOVA_PODMAN_SERVER_URL?.trim() || "http://host.containers.internal:3000",
    dataDir: getKovaDataDir(),
    hostPiAgentDir:
      process.env.KOVA_HOST_PI_AGENT_DIR?.trim() || path.join(os.homedir(), ".pi", "agent"),
    idleTimeoutSeconds: resolveSandboxIdleTimeoutSeconds(),
  };
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || fallback;
}

export function deterministicPodmanContainerName(workspaceId: string, userId: string): string {
  return `kova-harness-${sanitizeSegment(workspaceId, "ws")}-${sanitizeSegment(userId, "user")}`;
}

export async function syncHostPiConfigToUserVolume(
  userVolumeHostDir: string,
  hostPiAgentDir = resolvePodmanSandboxEnvConfig().hostPiAgentDir,
  workspaceId?: string
): Promise<string[]> {
  const safeWs = workspaceId?.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") ?? "";
  const targetDir = safeWs
    ? path.join(userVolumeHostDir, ".pi-agent", safeWs)
    : path.join(userVolumeHostDir, ".pi-agent");
  await mkdir(targetDir, { recursive: true });

  // Respect web-managed model provider configs once synced by Kova Control Plane
  if (existsSync(path.join(targetDir, ".kova-managed.json"))) {
    return [];
  }

  if (!existsSync(/* turbopackIgnore: true */ hostPiAgentDir)) {
    return [];
  }

  const synced: string[] = [];
  for (const filename of DEFAULT_HOST_PI_CONFIG_FILES) {
    // The host config and mounted user volume are resolved at runtime.
    const src = path.join(/* turbopackIgnore: true */ hostPiAgentDir, filename);
    const dst = path.join(/* turbopackIgnore: true */ targetDir, filename);
    if (!existsSync(/* turbopackIgnore: true */ src)) continue;

    try {
      const srcStat = await stat(/* turbopackIgnore: true */ src);
      if (!srcStat.isFile()) continue;

      let shouldCopy = true;
      if (existsSync(/* turbopackIgnore: true */ dst)) {
        const dstStat = await stat(/* turbopackIgnore: true */ dst);
        shouldCopy = srcStat.mtimeMs > dstStat.mtimeMs || srcStat.size !== dstStat.size;
      }

      if (shouldCopy) {
        await copyFile(src, dst);
        synced.push(filename);
      }
    } catch {
      // Non-fatal config sync error
    }
  }

  return synced;
}

export async function ensurePodmanVolume(
  scopeType: "user" | "workspace",
  scopeId: string
): Promise<EnsureSandboxVolumeOutput> {
  const cfg = resolvePodmanSandboxEnvConfig();
  const safeId = sanitizeSegment(scopeId, scopeType);
  const hostDir =
    scopeType === "user"
      ? path.join(cfg.dataDir, "users", safeId)
      : path.join(cfg.dataDir, "workspaces", safeId);

  const subdirs =
    scopeType === "user"
      ? ["sessions", "files", "agents", "skills", ".pi-agent"]
      : ["sessions", "files", "uploads", "artifacts", "agents", "skills"];

  const existed = existsSync(hostDir);
  await Promise.all(subdirs.map((sub) => mkdir(path.join(hostDir, sub), { recursive: true })));

  if (scopeType === "user") {
    await syncHostPiConfigToUserVolume(hostDir, cfg.hostPiAgentDir);
  }

  return {
    externalVolumeId: hostDir,
    volumeName: `podman-${scopeType}-${safeId}`,
    reused: existed,
  };
}

export async function isPodmanSandboxRunning(containerName: string): Promise<boolean> {
  const cfg = resolvePodmanSandboxEnvConfig();
  try {
    const { stdout } = await execFileAsync(
      cfg.binary,
      ["inspect", "-f", "{{.State.Running}}", containerName],
      { timeout: 8_000 }
    );
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

export async function stopPodmanSandbox(containerName: string): Promise<void> {
  const cfg = resolvePodmanSandboxEnvConfig();
  try {
    await execFileAsync(cfg.binary, ["rm", "-f", containerName], { timeout: 15_000 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (!msg.includes("no such container") && !msg.includes("No such container")) {
      throw error;
    }
  }
}

export async function startOrResumePodmanSandbox(
  input: StartOrResumeSandboxInput
): Promise<StartOrResumeSandboxOutput> {
  const cfg = resolvePodmanSandboxEnvConfig();
  const workspaceId = input.metadata?.kovaWorkspaceId || "ws-default";
  const userId = input.metadata?.kovaUserId || "user-me";
  const piAgentDir = input.piAgentDir || resolveSandboxPiAgentDir(workspaceId);
  const containerName =
    input.existingSandboxId?.trim() || deterministicPodmanContainerName(workspaceId, userId);

  const safeWsSegment = sanitizeTenantSegment(workspaceId, "workspaceId");
  await Promise.all([
    syncHostPiConfigToUserVolume(input.userVolumeId, cfg.hostPiAgentDir, workspaceId),
    mkdir(path.join(input.userVolumeId, "workspaces", safeWsSegment, "uploads"), {
      recursive: true,
    }),
    mkdir(path.join(input.userVolumeId, "workspaces", safeWsSegment, "artifacts"), {
      recursive: true,
    }),
  ]);

  if (await isPodmanSandboxRunning(containerName)) {
    return {
      externalSandboxId: containerName,
      templateId: cfg.image,
      reused: true,
    };
  }

  await stopPodmanSandbox(containerName).catch(() => {});

  if (!input.runtimeBridge.rawToken) {
    throw new Error("启动 Podman 沙箱需要有效的 runtime token");
  }

  const workspaceMount = input.workspaceReadOnly
    ? `${input.workspaceVolumeId}:${WORKSPACE_VOLUME_MOUNT_PATH}:ro`
    : `${input.workspaceVolumeId}:${WORKSPACE_VOLUME_MOUNT_PATH}`;

  const args = [
    "run",
    "-d",
    "--name",
    containerName,
    "--label",
    "kova.managed=true",
    "--label",
    `kova.workspace=${workspaceId}`,
    "--label",
    `kova.user=${userId}`,
    "-e",
    `KOVA_SERVER_URL=${cfg.serverUrl}`,
    "-e",
    `KOVA_RUNTIME_TOKEN=${input.runtimeBridge.rawToken}`,
    "-e",
    "KOVA_RUNTIME_KIND=cloud-sandbox",
    "-e",
    `KOVA_MACHINE_ID=${input.runtimeBridge.machineId}`,
    "-e",
    `KOVA_RUNTIME_NAME=${input.runtimeBridge.machineName}`,
    "-e",
    `KOVA_SANDBOX_ID=${containerName}`,
    "-e",
    `KOVA_RUNTIME_CWD=${SANDBOX_WORK_DIR}`,
    "-e",
    `PI_CODING_AGENT_DIR=${piAgentDir}`,
    "-e",
    `PI_CODING_AGENT_SESSION_DIR=${SANDBOX_PI_SESSION_DIR}`,
    "-v",
    `${input.userVolumeId}:${USER_VOLUME_MOUNT_PATH}`,
    "-v",
    workspaceMount,
    cfg.image,
  ];

  await execFileAsync(cfg.binary, args, { timeout: 30_000 });

  return {
    externalSandboxId: containerName,
    templateId: cfg.image,
    reused: false,
  };
}
