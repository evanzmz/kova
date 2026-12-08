import {
  Config,
  MAX_VOLUME_NAME_LEN,
  Sandbox,
  SandboxNotFoundError,
  Template,
  Volume,
  VolumeMount,
  VolumeNotFoundError,
  type TemplateBuild,
  type TemplateBuildOptions,
} from "@cubesandbox/sdk";
import {
  CloudSandboxNotConfiguredError,
  resolveSandboxPiAgentDir,
  SANDBOX_PI_AGENT_DIR,
  SANDBOX_PI_SESSION_DIR,
  SANDBOX_WORK_DIR,
  USER_VOLUME_MOUNT_PATH,
  WORKSPACE_VOLUME_MOUNT_PATH,
  type CubeSandboxEnvConfig,
  type EnsureSandboxVolumeInput,
  type EnsureSandboxVolumeOutput,
  type StartOrResumeSandboxInput,
  type StartOrResumeSandboxOutput,
} from "../types";

export function resolveCubeSandboxEnvConfig(): CubeSandboxEnvConfig | null {
  const apiUrl = process.env.CUBE_API_URL?.trim();
  const templateId = process.env.CUBE_TEMPLATE_ID?.trim();
  if (!apiUrl || !templateId) {
    return null;
  }

  const rawTimeout = Number(
    process.env.KOVA_SANDBOX_IDLE_TTL_SECONDS ?? process.env.CUBE_IDLE_TIMEOUT_SECONDS ?? "900"
  );
  const idleTimeoutSeconds =
    Number.isFinite(rawTimeout) && rawTimeout >= 60 ? Math.floor(rawTimeout) : 900;

  return {
    apiUrl,
    apiKey: process.env.CUBE_API_KEY?.trim() || process.env.E2B_API_KEY?.trim() || null,
    templateId,
    proxyNodeIp: process.env.CUBE_PROXY_NODE_IP?.trim() || null,
    volumeDriver: process.env.CUBE_VOLUME_DRIVER?.trim() || undefined,
    idleTimeoutSeconds,
    controlPlaneUrl: process.env.KOVA_CONTROL_PLANE_URL?.trim() || "http://localhost:3000",
  };
}

export function isCubeSandboxConfigured(): boolean {
  return resolveCubeSandboxEnvConfig() !== null;
}

function buildSdkConfig(envCfg: CubeSandboxEnvConfig): Config {
  return new Config({
    apiUrl: envCfg.apiUrl,
    apiKey: envCfg.apiKey,
    templateId: envCfg.templateId,
    proxyNodeIp: envCfg.proxyNodeIp,
    timeout: envCfg.idleTimeoutSeconds,
  });
}

function requireSdkConfig(): { envCfg: CubeSandboxEnvConfig; sdkConfig: Config } {
  const envCfg = resolveCubeSandboxEnvConfig();
  if (!envCfg) {
    throw new CloudSandboxNotConfiguredError();
  }
  return { envCfg, sdkConfig: buildSdkConfig(envCfg) };
}

export function toValidCubeVolumeName(prefix: string, rawId: string): string {
  const cleaned = `${prefix}-${rawId}`
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_VOLUME_NAME_LEN);
  return cleaned || `kova-vol-${Date.now()}`;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function ensureCubeVolume(
  input: EnsureSandboxVolumeInput
): Promise<EnsureSandboxVolumeOutput> {
  const { envCfg, sdkConfig } = requireSdkConfig();

  if (input.existingVolumeId) {
    try {
      const existing = await Volume.connect(input.existingVolumeId, { config: sdkConfig });
      return {
        externalVolumeId: existing.volumeId,
        volumeName: existing.name,
        reused: true,
      };
    } catch (error) {
      if (!(error instanceof VolumeNotFoundError)) {
        throw error;
      }
    }
  }

  const created = await Volume.create({
    name: input.volumeName,
    driver: input.driver ?? envCfg.volumeDriver,
    config: sdkConfig,
  });

  return {
    externalVolumeId: created.volumeId,
    volumeName: created.name,
    reused: false,
  };
}

async function bootstrapSandboxRuntimeDaemon(
  sb: Sandbox,
  bridge: StartOrResumeSandboxInput["runtimeBridge"],
  options?: { piAgentDir?: string; workspaceId?: string }
): Promise<void> {
  const piAgentDir = options?.piAgentDir || SANDBOX_PI_AGENT_DIR;
  const safeWs = options?.workspaceId?.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") || "";
  const dirs = [
    SANDBOX_PI_AGENT_DIR,
    piAgentDir,
    SANDBOX_PI_SESSION_DIR,
    `${USER_VOLUME_MOUNT_PATH}/files`,
    `${USER_VOLUME_MOUNT_PATH}/agents`,
    `${USER_VOLUME_MOUNT_PATH}/skills`,
    ...(safeWs
      ? [
          `${USER_VOLUME_MOUNT_PATH}/workspaces/${safeWs}/uploads`,
          `${USER_VOLUME_MOUNT_PATH}/workspaces/${safeWs}/artifacts`,
        ]
      : []),
    `${WORKSPACE_VOLUME_MOUNT_PATH}/sessions`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/files`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/uploads`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/artifacts`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/rooms`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/agents`,
    `${WORKSPACE_VOLUME_MOUNT_PATH}/skills`,
    SANDBOX_WORK_DIR,
  ];

  const mkdirCmd = `mkdir -p ${dirs.map(shellSingleQuote).join(" ")}`;

  const launchDaemonCmd = bridge.rawToken
    ? [
        `if ! pgrep -f "kova-runtime connect" >/dev/null 2>&1 && command -v kova-runtime >/dev/null 2>&1; then`,
        `  PI_CODING_AGENT_DIR=${shellSingleQuote(piAgentDir)}`,
        `  PI_CODING_AGENT_SESSION_DIR=${shellSingleQuote(SANDBOX_PI_SESSION_DIR)}`,
        `  nohup kova-runtime connect`,
        `    --server ${shellSingleQuote(bridge.serverUrl)}`,
        `    --token ${shellSingleQuote(bridge.rawToken)}`,
        `    --kind cloud-sandbox`,
        `    --sandbox-id ${shellSingleQuote(sb.sandboxId)}`,
        `    --machine-id ${shellSingleQuote(bridge.machineId)}`,
        `    --name ${shellSingleQuote(bridge.machineName)}`,
        `    --cwd ${shellSingleQuote(SANDBOX_WORK_DIR)}`,
        `    >/var/log/kova-runtime.log 2>&1 &`,
        `fi`,
      ].join(" ")
    : "true";

  await sb.commands.run(`${mkdirCmd} && ${launchDaemonCmd}`, {
    timeoutMs: 15_000,
  });
}

export async function startOrResumeCubeSandbox(
  input: StartOrResumeSandboxInput
): Promise<StartOrResumeSandboxOutput> {
  const { envCfg, sdkConfig } = requireSdkConfig();
  const workspaceId = input.metadata?.kovaWorkspaceId;
  const piAgentDir = input.piAgentDir || resolveSandboxPiAgentDir(workspaceId);

  if (input.existingSandboxId) {
    try {
      const existing = await Sandbox.connect(input.existingSandboxId, { config: sdkConfig });
      await existing.setTimeout(envCfg.idleTimeoutSeconds);
      await bootstrapSandboxRuntimeDaemon(existing, input.runtimeBridge, {
        piAgentDir,
        workspaceId,
      });
      const out = {
        externalSandboxId: existing.sandboxId,
        templateId: existing.templateId || envCfg.templateId,
        reused: true,
      };
      existing.close();
      return out;
    } catch (error) {
      if (!(error instanceof SandboxNotFoundError)) {
        console.warn(
          "[cloud-sandbox] Reconnect failed, recreating MicroVM with persistent volumes:",
          error
        );
      }
    }
  }

  const [userVol, workspaceVol] = await Promise.all([
    Volume.connect(input.userVolumeId, { config: sdkConfig }),
    Volume.connect(input.workspaceVolumeId, { config: sdkConfig }),
  ]);

  const envVars: Record<string, string> = {
    KOVA_SERVER_URL: input.runtimeBridge.serverUrl,
    KOVA_RUNTIME_KIND: "cloud-sandbox",
    KOVA_MACHINE_ID: input.runtimeBridge.machineId,
    KOVA_RUNTIME_NAME: input.runtimeBridge.machineName,
    KOVA_RUNTIME_CWD: SANDBOX_WORK_DIR,
    PI_CODING_AGENT_DIR: piAgentDir,
    PI_CODING_AGENT_SESSION_DIR: SANDBOX_PI_SESSION_DIR,
    KOVA_USER_VOLUME_DIR: USER_VOLUME_MOUNT_PATH,
    KOVA_WORKSPACE_VOLUME_DIR: WORKSPACE_VOLUME_MOUNT_PATH,
    ...(input.runtimeBridge.rawToken ? { KOVA_RUNTIME_TOKEN: input.runtimeBridge.rawToken } : {}),
  };

  const created = await Sandbox.create({
    template: envCfg.templateId,
    timeout: envCfg.idleTimeoutSeconds,
    lifecycle: {
      onTimeout: "pause",
      autoResume: true,
    },
    envVars,
    metadata: input.metadata,
    volumeMounts: {
      [USER_VOLUME_MOUNT_PATH]: userVol,
      [WORKSPACE_VOLUME_MOUNT_PATH]: input.workspaceReadOnly
        ? new VolumeMount(workspaceVol, { readOnly: true })
        : workspaceVol,
    },
    config: sdkConfig,
  });

  try {
    await bootstrapSandboxRuntimeDaemon(created, input.runtimeBridge, {
      piAgentDir,
      workspaceId,
    });
    return {
      externalSandboxId: created.sandboxId,
      templateId: created.templateId || envCfg.templateId,
      reused: false,
    };
  } finally {
    created.close();
  }
}

export async function pauseCubeSandbox(externalSandboxId: string): Promise<void> {
  const { sdkConfig } = requireSdkConfig();
  try {
    const sb = await Sandbox.connect(externalSandboxId, { config: sdkConfig });
    try {
      await sb.pause({ wait: true, timeoutMs: 30_000 });
    } finally {
      sb.close();
    }
  } catch (error) {
    if (!(error instanceof SandboxNotFoundError)) {
      throw error;
    }
  }
}

export async function killCubeSandbox(externalSandboxId: string): Promise<void> {
  const { sdkConfig } = requireSdkConfig();
  try {
    const sb = await Sandbox.connect(externalSandboxId, { config: sdkConfig });
    try {
      await sb.kill();
    } finally {
      sb.close();
    }
  } catch (error) {
    if (!(error instanceof SandboxNotFoundError)) {
      throw error;
    }
  }
}

export async function checkCubeSandboxHealth(): Promise<{ ok: boolean; detail?: unknown }> {
  const { sdkConfig } = requireSdkConfig();
  const detail = await Sandbox.health(sdkConfig);
  return { ok: true, detail };
}

export async function buildCubeSandboxTemplate(
  options: Omit<TemplateBuildOptions, "config">
): Promise<TemplateBuild> {
  const { sdkConfig } = requireSdkConfig();
  return Template.build({
    ...options,
    config: sdkConfig,
  });
}
