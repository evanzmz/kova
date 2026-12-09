export const USER_VOLUME_MOUNT_PATH = "/kova/user";
export const WORKSPACE_VOLUME_MOUNT_PATH = "/kova/workspace";
export const SANDBOX_WORK_DIR = "/work";
export const SANDBOX_PI_AGENT_DIR = "/kova/user/.pi-agent";
export const SANDBOX_PI_SESSION_DIR = "/kova/user/sessions";

/**
 * Resolves the workspace-scoped Pi config directory inside `/kova/user/.pi-agent/<workspaceId>`
 * so concurrent Cloud Sandboxes for the same user across multiple workspaces never overwrite each other.
 */
export function resolveSandboxPiAgentDir(workspaceId?: string): string {
  const cleaned = workspaceId?.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") ?? "";
  return cleaned ? `${SANDBOX_PI_AGENT_DIR}/${cleaned}` : SANDBOX_PI_AGENT_DIR;
}

export type ContainerEngine = "docker" | "podman";

export type CloudSandboxDriver = "podman" | "cubesandbox";

export interface CubeSandboxEnvConfig {
  apiUrl: string;
  apiKey: string | null;
  templateId: string;
  proxyNodeIp: string | null;
  volumeDriver?: string;
  idleTimeoutSeconds: number;
  controlPlaneUrl: string;
}

export interface PodmanSandboxEnvConfig {
  engine: ContainerEngine;
  binary: string;
  image: string;
  serverUrl: string;
  dataDir: string;
  hostPiAgentDir: string;
  idleTimeoutSeconds: number;
}

export type ContainerSandboxEnvConfig = PodmanSandboxEnvConfig;

export interface EnsureSandboxVolumeInput {
  existingVolumeId?: string | null;
  volumeName: string;
  driver?: string;
}

export interface EnsureSandboxVolumeOutput {
  externalVolumeId: string;
  volumeName: string;
  reused: boolean;
}

export interface StartOrResumeSandboxInput {
  existingSandboxId?: string | null;
  userVolumeId: string;
  workspaceVolumeId: string;
  workspaceReadOnly?: boolean;
  piAgentDir?: string;
  runtimeBridge: {
    serverUrl: string;
    rawToken?: string;
    machineId: string;
    machineName: string;
  };
  metadata?: Record<string, string>;
}

export interface StartOrResumeSandboxOutput {
  externalSandboxId: string;
  templateId: string;
  reused: boolean;
}

export function resolveSandboxIdleTimeoutSeconds(): number {
  const raw = Number(
    process.env.KOVA_SANDBOX_IDLE_TTL_SECONDS ?? process.env.CUBE_IDLE_TIMEOUT_SECONDS ?? "900"
  );
  if (!Number.isFinite(raw) || raw < 30) {
    return 900;
  }
  return Math.floor(raw);
}

export function resolveActiveSandboxDriver(): CloudSandboxDriver {
  const explicit = process.env.KOVA_SANDBOX_DRIVER?.trim().toLowerCase();
  if (explicit === "cubesandbox") return "cubesandbox";
  if (explicit === "docker" || explicit === "podman" || explicit === "container") {
    return "podman";
  }
  if (process.env.CUBE_API_URL?.trim() && process.env.CUBE_TEMPLATE_ID?.trim()) {
    return "cubesandbox";
  }
  return "podman";
}

export class CloudSandboxNotConfiguredError extends Error {
  readonly code = "CLOUD_SANDBOX_NOT_CONFIGURED";

  constructor(
    message = "尚未配置云端沙箱驱动（请检查本机 Docker / Podman 环境或配置 CUBE_API_URL 与 CUBE_TEMPLATE_ID）"
  ) {
    super(message);
    this.name = "CloudSandboxNotConfiguredError";
  }
}
