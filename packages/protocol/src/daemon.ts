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
  /** Formatted tool input/arguments preview (redacted & bounded) */
  input?: string;
  /** Tool execution output/result preview (redacted & bounded) */
  output?: string;
  /** True when output preview was truncated to fit the transport budget */
  outputTruncated?: boolean;
  /**
   * Optional timeline entry kind (defaults to `"tool"`).
   * `"thinking"` / `"note"` allow storing interleaved reasoning & operations
   * in exact chronological order alongside tool calls.
   */
  kind?: "tool" | "thinking" | "note";
  /** Text content for `"thinking"` or `"note"` timeline steps */
  text?: string;
}

export interface RuntimeReasoningOptions {
  reasoningEfforts?: string[];
  /** Reported by the bridge when the run leaves effort to the CLI. */
  automaticReasoningEffort?: string;
}

export interface RuntimeModelOption extends RuntimeReasoningOptions {
  id: string;
  name: string;
  resolvedModel?: string;
}

export function isRuntimeReasoningEffort(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/i.test(value);
}

export function isGlmModelWithThreeEffortLevels(model?: RuntimeModelOption): boolean {
  if (!model) return false;
  const id = (model.resolvedModel ?? model.id).replace(/\s*\[1m\]$/i, "");
  // https://docs.bigmodel.cn/api-reference/模型-api/对话补全
  return /^glm-(?:5\.4|5\.3(?:-flash(?:x(?:-legal)?)?)?)$/i.test(id);
}

export interface ProbedCli {
  provider: LocalCliProvider;
  displayName: string;
  binaryPath: string;
  version?: string;
  defaultModel?: string;
  models?: RuntimeModelOption[];
  sessionReasoning?: RuntimeReasoningOptions | null;
}

export interface DaemonDirectoryEntry {
  name: string;
  path: string;
  isGitRepo?: boolean;
}

export interface DaemonDirectoryRoot {
  label: string;
  path: string;
  kind: "managed" | "startup" | "home" | "workspace" | "git";
  isGitRepo?: boolean;
}

export interface DaemonDirectoryBrowseResponse {
  requestId?: string;
  currentPath: string;
  parentPath?: string | null;
  homeDir?: string;
  startupCwd?: string;
  defaultManagedRoot?: string;
  roots: DaemonDirectoryRoot[];
  entries: DaemonDirectoryEntry[];
  error?: string;
}

/**
 * Optional per-run execution overrides serialized with `agent_runs` and delivered
 * to `@kova/runtime` upon claiming a run.
 */
export interface AgentRunExecutionConfig {
  cwd?: string;
  roomId?: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  reasoningEffort?: string;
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
  roomId?: string;
  taskId?: string;
  cwd?: string;
  prompt: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  reasoningEffort?: string;
  enabledConnectorIds?: string[];
  externalSessionId?: string;
  /** Short-lived Run-Scoped JWT used by `kova-mcp` / internal tool APIs. */
  runToken?: string;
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
  | { type: "run_abort"; runId: string; scopeKey: string }
  | {
      type: "fs_list";
      requestId: string;
      path?: string;
      action?: "list" | "mkdir";
      folderName?: string;
    };

export interface SavedRuntimeConfig {
  server: string;
  token: string;
  machineId?: string;
  kind?: RuntimeDaemonKind;
  sandboxId?: string;
  name?: string;
  cwd?: string;
}
