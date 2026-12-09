import type {
  ClaimedRun,
  DaemonRunEvent,
  LocalCliProvider,
  ProbedCli,
  RuntimeDaemonKind,
  SavedRuntimeConfig,
  ToolCallTrace,
} from "@kova/protocol";

export type {
  ClaimedRun,
  DaemonRunEvent,
  LocalCliProvider,
  ProbedCli,
  RuntimeDaemonKind,
  SavedRuntimeConfig,
  ToolCallTrace,
};

export interface RuntimeBridgeContext {
  serverUrl: string;
  runtimeToken: string;
  runToken?: string;
  kind: RuntimeDaemonKind;
  acpPermissionPolicy?: "cancel" | "allow-once";
}

export interface DriverCallbacks {
  onDelta: (text: string) => void;
  onThinking?: (text: string) => void;
  onTool: (trace: ToolCallTrace) => void;
  onFileAsset: (filePath: string, sourceTool?: string) => void;
  onModelLabel?: (label: string) => void;
}

export interface DriverResult {
  content: string;
  thinking?: string;
  toolCalls: ToolCallTrace[];
  externalSessionId?: string;
  modelLabel?: string;
  error?: string;
}
