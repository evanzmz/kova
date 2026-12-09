import type {
  ExecutionSurface,
  MessageAttachment,
  TaskPriority,
  TaskStatus,
  TeamMemberSnapshot,
} from "@kova/protocol";

export type ContextSurface = ExecutionSurface;

export type ContextPriority = "p0_contract" | "p1_working" | "p2_index" | "p3_optional";

export interface ContextBlock {
  id: string;
  source: string;
  priority: ContextPriority;
  content: string;
  estimatedTokens: number;
  included: boolean;
  droppedReason?: string;
}

export interface ContextBudgetPolicy {
  /** Maximum estimated prompt tokens (P0/P1 core blocks are always preserved). */
  maxTokens?: number;
  /** Token budget reserved for verbatim recent messages before rolling into summary. */
  recentWindowMaxTokens?: number;
  /** Maximum number of recent messages kept verbatim before summarizing older ones. */
  maxRecentMessages?: number;
  /** Token cap for the rolling summary digest of older overflow messages. */
  summaryMaxTokens?: number;
}

export interface ContextMessageItem {
  senderName: string;
  senderKind: "human" | "agent" | "system";
  content: string;
  createdAt?: string;
}

export interface CompiledContext {
  surface: ContextSurface;
  /** Final compiled prompt string sent to the target Harness CLI via `@kova/runtime`. */
  prompt: string;
  /** Optional system-level instructions when supported by the target harness. */
  systemPrompt?: string;
  /** Inspectable blocks for budgeting and Context Inspector debugging. */
  blocks: ContextBlock[];
  totalEstimatedTokens: number;
}

export interface RoomContextInput {
  roomId: string;
  roomName: string;
  roomDescription?: string;
  roomAnnouncement?: string;
  agentName?: string;
  agentHandle?: string;
  agentRole?: string;
  customSystemPrompt?: string;
  isLocalRuntime?: boolean;
  localMachineName?: string;
  workingDirectory?: string;
  userContent: string;
  mentions?: string[];
  /** Unseen/recent room messages since the last agent turn (oldest -> newest). */
  recentMessages?: ContextMessageItem[];
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}

export interface RoomThreadContextInput {
  roomId: string;
  roomName: string;
  roomDescription?: string;
  roomAnnouncement?: string;
  threadId: string;
  threadTitle: string;
  isFirstTurn: boolean;
  isTeamCaptain?: boolean;
  teamRoster?: TeamMemberSnapshot[];
  agentName?: string;
  agentHandle?: string;
  agentRole?: string;
  customSystemPrompt?: string;
  isLocalRuntime?: boolean;
  localMachineName?: string;
  workingDirectory?: string;
  userContent: string;
  roomBackgroundMessages?: ContextMessageItem[];
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}

export interface RoomTeamTaskDependencyDeliverable {
  seq: number;
  title: string;
  assigneeName: string;
  assigneeHandle: string;
  status: string;
  resultSummary: string;
  artifactPaths?: string[];
}

export interface RoomTeamTaskContextInput {
  roomId: string;
  roomName: string;
  roomDescription?: string;
  roomAnnouncement?: string;
  threadId: string;
  threadTitle: string;
  taskId: string;
  taskSeq: number;
  taskTitle: string;
  taskBrief: string;
  isFirstTurn: boolean;
  agentName: string;
  agentHandle: string;
  agentRole?: string;
  customSystemPrompt?: string;
  isLocalRuntime?: boolean;
  localMachineName?: string;
  workingDirectory?: string;
  originalUserGoal: string;
  upstreamDeliverables?: RoomTeamTaskDependencyDeliverable[];
  userContent: string;
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}

export interface ContextTaskSummary {
  id: string;
  code: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate?: string;
}

export interface ContextTaskCommentItem {
  authorName: string;
  content: string;
  createdAt?: string;
}

export interface TaskSessionContextInput {
  task: ContextTaskSummary;
  sessionId: string;
  isFirstTurn: boolean;
  userContent: string;
  agentName?: string;
  agentHandle?: string;
  agentRole?: string;
  customSystemPrompt?: string;
  recentComments?: ContextTaskCommentItem[];
  workingDirectory?: string;
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}

export interface SecretaryWorkspaceIndex {
  workspaceId: string;
  workspaceName: string;
  roomCount: number;
  roomNames: string[];
  taskCounts: {
    total: number;
    backlog: number;
    todo: number;
    in_progress: number;
    in_review: number;
    blocked: number;
  };
  onlineMachineCount: number;
  totalMachineCount: number;
}

export interface SecretaryContextInput {
  index: SecretaryWorkspaceIndex;
  workingDirectory?: string;
  userContent: string;
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}

export interface AgentChatContextInput {
  workspaceId: string;
  workspaceName: string;
  targetKey: string;
  agentName: string;
  agentHandle: string;
  agentRole?: string;
  customSystemPrompt?: string;
  isLocalRuntime?: boolean;
  localMachineName?: string;
  workingDirectory?: string;
  userContent: string;
  attachments?: MessageAttachment[];
  enabledConnectorIds?: string[] | null;
  budget?: ContextBudgetPolicy;
}
