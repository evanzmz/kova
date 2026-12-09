import {
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type AgentShareStatus,
  type AuthUser,
  type MessageAttachment,
  type ModelProviderItem,
  type RoomTeamTaskStatus,
  type RoomThreadMessageKind,
  type RuntimeProvider as ProtocolRuntimeProvider,
  type RuntimeVisibility,
  type RuntimeModelOption,
  type RuntimeReasoningOptions,
  type TaskPriority,
  type TaskStatus,
  type TeamMemberSnapshot,
  type TeamPhase,
  type ToolCallTrace,
  type WorkspaceDecisionConfigItem,
  type WorkspaceFileItem,
  type WorkspaceMemberItem,
  type WorkspaceRole,
} from "@kova/protocol";

export {
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type RoomTeamTaskStatus,
  type RoomThreadMessageKind,
  type TaskPriority,
  type TaskStatus,
  type TeamMemberSnapshot,
  type TeamPhase,
  type ToolCallTrace,
};

export type MemberKind = "human" | "agent";

export type RoomAiReplyMode = "mention" | "auto";
export type RoomAgentSource = "default" | "custom" | "runtime";

export interface RoomMember {
  id: string;
  handle: string;
  name: string;
  kind: MemberKind;
  role?: string;
  avatarText: string;
  avatarTone: "neutral" | "blue" | "violet" | "emerald" | "amber";
  avatar?: string | null;
  agentSource?: RoomAgentSource;
  agentId?: string;
  runtimeId?: string;
  machineName?: string;
  brandHint?: string;
}

export interface Workspace {
  id: string;
  name: string;
  keyPrefix: string;
  description?: string;
  enabledConnectorIds?: string[];
  createdAt: string;
}

export interface Room {
  id: string;
  workspaceId: string;
  createdByUserId?: string;
  isDefault?: boolean;
  name: string;
  description?: string;
  announcement?: string;
  aiReplyMode?: RoomAiReplyMode;
  myLocalWorkingDirectory?: string;
  members: RoomMember[];
  createdAt: string;
  updatedAt: string;
}

export interface MessageReplyPreview {
  id: string;
  senderName: string;
  content: string;
}

export type RoomMessageType = "chat" | "thread_card" | "thread_summary";
export type RoomThreadStatus = "running" | "completed" | "failed" | "cancelled";

export interface RoomTeamTaskItem {
  id: string;
  threadId: string;
  roomId: string;
  workspaceId: string;
  seq: number;
  title: string;
  brief: string;
  dependsOn: string[];
  assigneeMemberId: string;
  assigneeName: string;
  assigneeHandle: string;
  assigneeSource?: RoomAgentSource;
  brandHint?: string;
  avatarText?: string;
  avatarTone?: RoomMember["avatarTone"];
  runtimeId?: string;
  workingDirectory?: string;
  scopeKey: string;
  status: RoomTeamTaskStatus;
  statusSummary?: string;
  resultSummary?: string;
  artifactPaths?: string[];
  attempt: number;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomThreadItem {
  id: string;
  roomId: string;
  workspaceId: string;
  kind: "single" | "team";
  title: string;
  triggerMessageId: string;
  createdByUserId: string;
  createdByName: string;
  agentMemberId: string;
  agentName: string;
  agentHandle: string;
  agentSource?: RoomAgentSource;
  brandHint?: string;
  avatarText?: string;
  avatarTone?: RoomMember["avatarTone"];
  runtimeId?: string;
  workingDirectory?: string;
  scopeKey: string;
  teamMembers?: TeamMemberSnapshot[];
  teamPhase?: TeamPhase;
  captainRoundCount?: number;
  status: RoomThreadStatus;
  statusSummary?: string;
  sharedMessageId?: string;
  sharedAt?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomThreadMessageItem {
  id: string;
  threadId: string;
  teamTaskId?: string;
  messageKind?: RoomThreadMessageKind;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  modelLabel?: string;
  createdAt: string;
}

export interface ChatMessageItem {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  mentions?: string[];
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  replyTo?: MessageReplyPreview;
  messageType?: RoomMessageType;
  threadId?: string;
  modelLabel?: string;
  createdAt: string;
}

export interface SecretaryMessageItem {
  id: string;
  workspaceId: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  modelLabel?: string;
  createdAt: string;
}

export type AgentChatTargetKind = "custom" | "runtime";

export interface CustomAgentItem {
  id: string;
  workspaceId: string;
  createdByUserId?: string;
  createdByName?: string;
  shareStatus: AgentShareStatus;
  shareRequestedAt?: string;
  shareReviewedByUserId?: string;
  shareReviewedAt?: string;
  shareRejectReason?: string;
  handle: string;
  name: string;
  role?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  avatarText: string;
  avatarTone: "neutral" | "blue" | "violet" | "emerald" | "amber";
  createdAt: string;
}

export interface AgentChatMessageItem {
  id: string;
  sessionId?: string;
  workspaceId: string;
  targetKey: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  modelLabel?: string;
  createdAt: string;
}

export interface AgentChatSession {
  id: string;
  workspaceId: string;
  userId?: string;
  targetKey: string;
  title: string;
  workingDirectory?: string;
  messages: AgentChatMessageItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SecretaryModelOverride {
  providerId: string;
  modelId: string;
}

export interface TaskColumnConfig {
  status: TaskStatus;
  label: string;
}

export const TASK_COLUMNS: readonly TaskColumnConfig[] = [
  { status: "backlog", label: "待规划" },
  { status: "todo", label: "待办" },
  { status: "in_progress", label: "进行中" },
  { status: "in_review", label: "审核中" },
  { status: "blocked", label: "已阻塞" },
] as const;

export interface TaskPriorityConfig {
  value: TaskPriority;
  label: string;
}

export const TASK_PRIORITIES: readonly TaskPriorityConfig[] = [
  { value: "urgent", label: "紧急" },
  { value: "high", label: "高" },
  { value: "medium", label: "中" },
  { value: "low", label: "低" },
] as const;

export type TaskActivityAction =
  | "created"
  | "status_changed"
  | "priority_changed"
  | "assignee_changed"
  | "due_date_changed"
  | "session_created"
  | "asset_added"
  | "updated";

export interface TaskActivity {
  id: string;
  actorName: string;
  actorInitial: string;
  action: TaskActivityAction;
  summary: string;
  createdAt: string;
}

export interface TaskComment {
  id: string;
  authorName: string;
  authorInitial: string;
  content: string;
  createdAt: string;
}

export type TaskAssetKind = "file" | "snippet" | "note" | "link";

export interface TaskAsset {
  id: string;
  taskId: string;
  sessionId?: string;
  kind: TaskAssetKind;
  title: string;
  pathOrUrl?: string;
  content?: string;
  sourceTool?: string;
  createdAt: string;
}

export type RuntimeMachineKind = "cloud" | "local" | "cloud-sandbox";
export type RuntimeProvider = ProtocolRuntimeProvider;
export type RuntimeStatus = "online" | "offline";
export type SandboxLifecycleState = "standby" | "starting" | "running" | "paused" | "error";

export interface RuntimeTokenItem {
  id: string;
  workspaceId: string;
  ownerUserId?: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface AgentRuntimeItem {
  id: string;
  machineId: string;
  workspaceId: string;
  provider: RuntimeProvider;
  displayName: string;
  binaryPath?: string;
  version?: string;
  defaultModel?: string;
  models?: RuntimeModelOption[];
  sessionReasoning?: RuntimeReasoningOptions;
  status: RuntimeStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeMachineItem {
  id: string;
  workspaceId: string;
  tokenId?: string;
  ownerUserId?: string;
  ownerName?: string;
  visibility?: RuntimeVisibility;
  kind: RuntimeMachineKind;
  name: string;
  hostname?: string;
  os?: string;
  arch?: string;
  cwd?: string;
  cliVersion?: string;
  status: RuntimeStatus;
  runningCount: number;
  lastSeenAt?: string;
  createdAt: string;
  updatedAt: string;
  runtimes: AgentRuntimeItem[];
  /** Cloud Harness sandbox lifecycle fields (present when `kind === "cloud-sandbox"`). */
  sandboxState?: SandboxLifecycleState;
  sandboxDriver?: "podman" | "cubesandbox";
  idleTtlSeconds?: number;
  lastActiveAt?: string;
  sandboxError?: string;
}

export interface TaskSession {
  id: string;
  taskId: string;
  workspaceId: string;
  createdByUserId?: string;
  title: string;
  agentId?: string;
  agentName: string;
  modelLabel?: string;
  runtimeId?: string;
  externalSessionId?: string;
  messages: ChatMessageItem[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskItem {
  id: string;
  code: string;
  workspaceId: string;
  roomId: string;
  createdByUserId?: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate?: string;
  assigneeUserId?: string;
  assigneeName: string;
  assigneeInitial: string;
  activities: TaskActivity[];
  comments: TaskComment[];
  assets: TaskAsset[];
  createdAt: string;
  updatedAt: string;
}

export interface LocalStoreData {
  version: 1;
  taskCounters: Record<string, number>;
  workspaces: Workspace[];
  rooms: Room[];
  messagesByRoom: Record<string, ChatMessageItem[]>;
  threadsByRoom?: Record<string, RoomThreadItem[]>;
  teamTasksByThread?: Record<string, RoomTeamTaskItem[]>;
  threadMessagesByThread?: Record<string, RoomThreadMessageItem[]>;
  roomReadAtByRoom?: Record<string, string>;
  secretaryMessagesByWorkspace: Record<string, SecretaryMessageItem[]>;
  modelProviders: ModelProviderItem[];
  decisionConfigByWorkspace?: Record<string, WorkspaceDecisionConfigItem>;
  tasks: TaskItem[];
  taskSessions: TaskSession[];
  runtimeMachines: RuntimeMachineItem[];
  runtimeTokens: RuntimeTokenItem[];
  agents?: CustomAgentItem[];
  agentChatSessions?: AgentChatSession[];
  agentChatMessagesByTarget?: Record<string, AgentChatMessageItem[]>;
  files?: WorkspaceFileItem[];
  membersByWorkspace?: Record<string, WorkspaceMemberItem[]>;
  rolesByWorkspace?: Record<string, WorkspaceRole>;
}

export interface PiRuntimeInfo {
  provider: string | null;
  providerId: string | null;
  providerName: string | null;
  model: string | null;
  modelName: string | null;
  configured: boolean;
  agentDir: string;
  storageBackend: "postgresql+redis";
}

export interface WorkbenchStateResponse {
  user: AuthUser;
  store: LocalStoreData;
  pi: PiRuntimeInfo;
}

export type SettingsSection =
  "profile" | "workspace" | "providers" | "runtimes" | "connectors" | "members";

export type WorkbenchTab =
  | { id: "kova"; kind: "secretary" }
  | { id: "settings"; kind: "settings" }
  | { id: "files"; kind: "files" }
  | { id: string; kind: "room"; roomId: string }
  | { id: string; kind: "agent"; targetKind: AgentChatTargetKind; targetId: string }
  | { id: "board"; kind: "board" }
  | { id: string; kind: "task"; taskId: string }
  | { id: string; kind: "task-session"; taskId: string; sessionId: string }
  | { id: string; kind: "room-thread"; roomId: string; threadId: string };

export type TaskScope = "all" | "room";
export type TaskViewMode = "kanban" | "table";
