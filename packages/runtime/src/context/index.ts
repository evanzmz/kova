import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ClaimedRun, RuntimeBridgeContext } from "../types.js";

export interface ResolvedMcpCommand {
  command: string;
  args: string[];
}

export interface PiContextInjectionFlags {
  extraArgs: string[];
  env: NodeJS.ProcessEnv;
}

const MCP_FORWARDED_ENV_KEYS = [
  "KOVA_SERVER_URL",
  "KOVA_RUNTIME_TOKEN",
  "KOVA_RUN_JWT",
  "KOVA_WORKSPACE_ID",
  "KOVA_SCOPE_TYPE",
  "KOVA_SCOPE_ID",
  "KOVA_ROOM_ID",
  "KOVA_TASK_ID",
  "KOVA_ENABLED_CONNECTORS",
  "KOVA_USER_VOLUME_DIR",
  "KOVA_WORKSPACE_VOLUME_DIR",
] as const;

/**
 * Resolves the native Pi Extension entry point (`pi-extension.js`) in both:
 * - Local monorepo (`packages/tools/dist/pi-extension.js`)
 * - Cloud Harness Sandboxes (`/opt/kova-tools/dist/pi-extension.js`)
 */
export function resolveKovaPiExtensionPath(): string | null {
  const envOverride = process.env.KOVA_PI_EXTENSION_PATH?.trim();
  if (envOverride && existsSync(envOverride)) {
    return envOverride;
  }

  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const monorepoExt = path.resolve(currentDir, "../../../tools/dist/pi-extension.js");
    if (existsSync(monorepoExt)) {
      return monorepoExt;
    }
  } catch {
    // Fall through to sandbox path
  }

  const sandboxExt = "/opt/kova-tools/dist/pi-extension.js";
  if (existsSync(sandboxExt)) {
    return sandboxExt;
  }

  return null;
}

/**
 * Removes legacy `mcpServers.kova` from `<agentDir>/mcp.json` once Pi switches to the native
 * Kova Pi Extension, while keeping any user-configured third-party MCP servers untouched.
 * Returns `true` if other user-defined MCP servers remain configured.
 */
function stripLegacyKovaMcpEntry(agentDir: string): boolean {
  const mcpConfigPath = path.join(agentDir, "mcp.json");
  if (!existsSync(mcpConfigPath)) return false;

  try {
    const parsed = JSON.parse(readFileSync(mcpConfigPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return false;
    }
    const config = parsed as Record<string, unknown>;
    const servers =
      config.mcpServers &&
      typeof config.mcpServers === "object" &&
      !Array.isArray(config.mcpServers)
        ? ({ ...(config.mcpServers as Record<string, unknown>) } as Record<string, unknown>)
        : {};

    if ("kova" in servers) {
      delete servers.kova;
      const nextConfig = { ...config, mcpServers: servers };
      writeFileSync(mcpConfigPath, `${JSON.stringify(nextConfig, null, 2)}\n`, "utf8");
    }

    return Object.keys(servers).length > 0;
  } catch {
    return false;
  }
}

/**
 * Resolves how to launch `@kova/tools`'s `kova-mcp` stdio server (used by local Codex / Claude CLIs):
 * - Cloud Harness Sandboxes (`/opt/kova-tools/dist/mcp-server.js` or `/usr/local/bin/kova-mcp`)
 * - Local monorepo / laptop CLIs (sibling `packages/tools/dist/mcp-server.js` or PATH `kova-mcp`)
 */
export function resolveKovaMcpCommand(): ResolvedMcpCommand {
  const envOverride = process.env.KOVA_MCP_BIN?.trim();
  if (envOverride) {
    return { command: envOverride, args: [] };
  }

  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    // Built location: packages/runtime/dist/context/index.js -> packages/tools/dist/mcp-server.js
    const monorepoScript = path.resolve(currentDir, "../../../tools/dist/mcp-server.js");
    if (existsSync(monorepoScript)) {
      return { command: process.execPath, args: [monorepoScript] };
    }
  } catch {
    // Fall through to container/PATH candidates
  }

  const sandboxScript = "/opt/kova-tools/dist/mcp-server.js";
  if (existsSync(sandboxScript)) {
    return { command: process.execPath, args: [sandboxScript] };
  }

  const sandboxBin = "/usr/local/bin/kova-mcp";
  if (existsSync(sandboxBin)) {
    return { command: sandboxBin, args: [] };
  }

  return { command: "kova-mcp", args: [] };
}

/**
 * Builds per-run environment variables passed into the target CLI and its `kova-mcp` child server.
 */
export function buildKovaMcpEnv(
  run: ClaimedRun,
  bridge: RuntimeBridgeContext
): Record<string, string> {
  const connectorsValue =
    run.enabledConnectorIds === undefined
      ? "*"
      : run.enabledConnectorIds.length === 0
        ? "__none__"
        : run.enabledConnectorIds.join(",");

  const runJwt = run.runToken?.trim() || bridge.runToken?.trim();

  return {
    KOVA_SERVER_URL: bridge.serverUrl,
    KOVA_RUNTIME_TOKEN: runJwt ? "__none__" : bridge.runtimeToken,
    KOVA_RUN_JWT: runJwt || "__none__",
    KOVA_WORKSPACE_ID: run.workspaceId || "__none__",
    KOVA_SCOPE_TYPE: run.scopeType || "__none__",
    KOVA_SCOPE_ID: run.scopeId || "__none__",
    KOVA_ROOM_ID: run.roomId?.trim() || "__none__",
    KOVA_TASK_ID: run.taskId?.trim() || "__none__",
    KOVA_ENABLED_CONNECTORS: connectorsValue,
    KOVA_USER_VOLUME_DIR: process.env.KOVA_USER_VOLUME_DIR?.trim() || "/kova/user",
    KOVA_WORKSPACE_VOLUME_DIR: process.env.KOVA_WORKSPACE_VOLUME_DIR?.trim() || "/kova/workspace",
  };
}

/**
 * Registers/updates ONLY the `kova` entry inside `<agentDir>/mcp.json` using `${ENV}`
 * interpolation so no credentials are persisted to disk and user-defined servers stay intact.
 */
export function ensurePiMcpServerRegistered(agentDir: string): void {
  mkdirSync(agentDir, { recursive: true });
  const mcpConfigPath = path.join(agentDir, "mcp.json");

  let existing: Record<string, unknown> = {};
  if (existsSync(mcpConfigPath)) {
    try {
      const parsed = JSON.parse(readFileSync(mcpConfigPath, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    } catch {
      existing = {};
    }
  }

  const existingServers =
    existing.mcpServers &&
    typeof existing.mcpServers === "object" &&
    !Array.isArray(existing.mcpServers)
      ? ({ ...(existing.mcpServers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const mcpCmd = resolveKovaMcpCommand();
  const envMapping: Record<string, string> = {};
  for (const key of MCP_FORWARDED_ENV_KEYS) {
    envMapping[key] = `\${${key}}`;
  }

  const nextKovaEntry = {
    command: mcpCmd.command,
    args: mcpCmd.args,
    env: envMapping,
    exposure: "direct",
    description:
      "Kova workspace collaboration tools: inspect rooms & messages, manage kanban tasks & comments, and read/write tenant volume files.",
  };

  const nextConfig = {
    ...existing,
    mcpServers: {
      ...existingServers,
      kova: nextKovaEntry,
    },
  };

  const serialized = `${JSON.stringify(nextConfig, null, 2)}\n`;
  try {
    if (existsSync(mcpConfigPath) && readFileSync(mcpConfigPath, "utf8") === serialized) {
      return;
    }
  } catch {
    // Rewrite below
  }
  writeFileSync(mcpConfigPath, serialized, "utf8");
}

/**
 * Prepares mounted volume directories, native Kova Pi Extension (`--extension`), and per-run CLI flags for Pi CLI.
 * Pi Cloud Harness Sandboxes load Kova tools & lifecycle/guard hooks natively in-process without MCP.
 * Note: Pi CLI reads the config directory from `PI_CODING_AGENT_DIR` env var (NOT a `--agent-dir` flag).
 */
export function resolvePiContextInjection(
  run: ClaimedRun,
  bridge: RuntimeBridgeContext
): PiContextInjectionFlags {
  const extraArgs: string[] = [];
  const sessionDir = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
  const explicitAgentDir = process.env.PI_CODING_AGENT_DIR?.trim();
  const effectiveAgentDir =
    explicitAgentDir || path.join(os.homedir(), run.provider === "omp" ? ".omp" : ".pi", "agent");

  if (sessionDir) {
    mkdirSync(sessionDir, { recursive: true });
    extraArgs.push("--session-dir", sessionDir);
  }
  if (explicitAgentDir) {
    mkdirSync(explicitAgentDir, { recursive: true });
  }

  const piExtensionPath = resolveKovaPiExtensionPath();
  if (piExtensionPath) {
    extraArgs.push("--extension", piExtensionPath);
    const hasThirdPartyMcpServers = stripLegacyKovaMcpEntry(effectiveAgentDir);
    if (!hasThirdPartyMcpServers && run.provider !== "omp") {
      extraArgs.push("--no-mcp");
    }
  } else {
    // Fallback to legacy MCP only if pi-extension.js was not bundled
    const shouldEnableMcp =
      run.enabledConnectorIds === undefined || run.enabledConnectorIds.length > 0;
    if (
      shouldEnableMcp &&
      bridge.serverUrl &&
      (run.runToken || bridge.runToken || bridge.runtimeToken)
    ) {
      try {
        ensurePiMcpServerRegistered(effectiveAgentDir);
      } catch {
        // Non-fatal: continue execution even if mcp.json could not be written
      }
    }
  }

  if (run.modelProvider && run.modelId) {
    extraArgs.push("--provider", run.modelProvider, "--model", run.modelId);
  } else if (run.modelId) {
    extraArgs.push("--model", run.modelId);
  }

  const thinking =
    bridge.kind === "local" ? (run.reasoningEffort ?? run.thinkingLevel) : run.thinkingLevel;
  if (thinking) {
    extraArgs.push("--thinking", thinking);
  }

  if (run.systemPrompt?.trim()) {
    extraArgs.push("--append-system-prompt", run.systemPrompt.trim());
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...buildKovaMcpEnv(run, bridge),
    KOVA_RUNTIME_KIND: bridge.kind,
    ...(explicitAgentDir ? { PI_CODING_AGENT_DIR: explicitAgentDir } : {}),
  };

  return { extraArgs, env };
}

/**
 * Creates a temporary per-run MCP config JSON file for Claude Code (`--mcp-config <path>`).
 */
export function createClaudeMcpConfigFile(
  run: ClaimedRun,
  bridge: RuntimeBridgeContext
): { configPath: string; cleanup: () => void } | null {
  const shouldEnableMcp =
    run.enabledConnectorIds === undefined || run.enabledConnectorIds.length > 0;
  if (
    !shouldEnableMcp ||
    !bridge.serverUrl ||
    !(run.runToken || bridge.runToken || bridge.runtimeToken)
  ) {
    return null;
  }

  try {
    const mcpCmd = resolveKovaMcpCommand();
    const env = buildKovaMcpEnv(run, bridge);
    const dir = path.join(os.tmpdir(), "kova-mcp-configs");
    mkdirSync(dir, { recursive: true });
    const configPath = path.join(dir, `claude-${run.id.replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
    const payload = {
      mcpServers: {
        kova: {
          command: mcpCmd.command,
          args: mcpCmd.args,
          env,
        },
      },
    };
    writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    return {
      configPath,
      cleanup: () => {
        try {
          rmSync(configPath, { force: true });
        } catch {
          // Ignore cleanup errors
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Builds inline `-c` MCP server configuration flags & env vars for Codex CLI.
 */
export function buildCodexMcpInjection(
  run: ClaimedRun,
  bridge: RuntimeBridgeContext
): { configArgs: string[]; env: NodeJS.ProcessEnv } {
  const mcpEnv = buildKovaMcpEnv(run, bridge);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...mcpEnv,
  };

  const shouldEnableMcp =
    run.enabledConnectorIds === undefined || run.enabledConnectorIds.length > 0;
  if (
    !shouldEnableMcp ||
    !bridge.serverUrl ||
    !(run.runToken || bridge.runToken || bridge.runtimeToken)
  ) {
    return { configArgs: [], env };
  }

  const mcpCmd = resolveKovaMcpCommand();
  const configArgs = [
    "-c",
    `mcp_servers.kova.command=${JSON.stringify(mcpCmd.command)}`,
    "-c",
    `mcp_servers.kova.args=${JSON.stringify(mcpCmd.args)}`,
    "-c",
    `mcp_servers.kova.env_vars=${JSON.stringify([...MCP_FORWARDED_ENV_KEYS])}`,
  ];

  return { configArgs, env };
}
