import type { LocalCliProvider } from "./cli-catalog.js";
import type { ExecutionSurface, ThinkingLevel } from "./execution.js";

export type RuntimeMachineKind = "cloud" | "local" | "cloud-sandbox";
export type RuntimeProvider = "cloud-harness" | LocalCliProvider;
export type RuntimeStatus = "online" | "offline";
export type SandboxLifecycleState = "standby" | "starting" | "running" | "paused" | "error";
export type RuntimeDaemonKind = "local" | "cloud-sandbox";
export type { LocalCliProvider };

export interface ToolCallTrace {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

export interface ProbedCli {
  provider: LocalCliProvider;
  displayName: string;
  binaryPath: string;
  version?: string;
  defaultModel?: string;
}

/**
 * Optional per-run execution overrides serialized with `agent_runs` and delivered
 * to `@kova/runtime` upon claiming a run.
 */
export interface AgentRunExecutionConfig {
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[];
  agentId?: string;
  agentName?: string;
  agentHandle?: string;
}

export interface ClaimedRun {
  id: string;
  workspaceId: string;
  machineId: string;
  runtimeId: string;
  provider: LocalCliProvider;
  binaryPath?: string;
  scopeType: ExecutionSurface;
  scopeId: string;
  taskId?: string;
  prompt: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[];
  externalSessionId?: string;
}

export type DaemonRunEvent =
  | { type: "delta"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; trace: ToolCallTrace }
  | { type: "file_asset"; filePath: string; sourceTool?: string }
  | { type: "start"; agentName?: string; modelLabel?: string };

export type DaemonStreamEvent =
  | { type: "connected"; machineId: string; ts: string }
  | { type: "run_available"; runId: string; runtimeId: string }
  | { type: "run_abort"; runId: string; scopeKey: string };

export interface SavedRuntimeConfig {
  server: string;
  token: string;
  machineId?: string;
  kind?: RuntimeDaemonKind;
  sandboxId?: string;
  name?: string;
  cwd?: string;
}
