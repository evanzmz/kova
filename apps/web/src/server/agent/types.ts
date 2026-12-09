import type {
  AgentExecutionMode,
  ExecutionModelOverride,
  ExecutionSurface,
  KovaAgentEvent,
  KovaAgentEventListener,
  KovaAssistantMessageEvent,
  ThinkingLevel,
} from "@kova/protocol";
import type { TenantStorageContext } from "@kova/storage";

export type TenantContext = TenantStorageContext;

export type {
  AgentExecutionMode,
  KovaAgentEvent,
  KovaAgentEventListener,
  KovaAssistantMessageEvent,
};

export interface AgentIdentity {
  id: string;
  name: string;
  handle: string;
}

export interface AgentExecutionRequest {
  tenant: TenantContext;
  surface: ExecutionSurface;
  scopeKey: string;
  scopeId: string;
  roomId?: string;
  taskId?: string;
  workingDirectory?: string | null;
  triggerMessageId?: string;
  runtimeId?: string | null;
  externalSessionId?: string | null;
  agentIdentity: AgentIdentity;
  context: {
    systemPrompt?: string;
    prompt: string;
  };
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  signal?: AbortSignal;
}

export interface BridgedAgentExecutionResult {
  mode: AgentExecutionMode;
  runId: string;
  machineId: string;
  runtimeId: string;
  agentName: string;
  agentHandle: string;
  modelLabel?: string;
  externalSessionId?: string;
  workingDirectory?: string;
}

export type AgentExecutionResult = BridgedAgentExecutionResult;

export class AgentRouteError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = "AGENT_ROUTE_ERROR") {
    super(message);
    this.name = "AgentRouteError";
    this.statusCode = statusCode;
    this.code = code;
  }
}
