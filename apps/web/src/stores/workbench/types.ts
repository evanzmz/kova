import type { StoreApi } from "zustand";
import type { ComposerValue } from "@/components/ui/composer";
import type {
  AuthUser,
  ContextUsageSnapshot,
  CreateModelProviderInput,
  DecisionTestResult,
  DiscoverProviderModelsInput,
  DiscoverProviderModelsResult,
  ExecutionSurface,
  ModelProviderItem,
  ProviderTestResult,
  SessionExecutionPreferences,
  TestDraftProviderInput,
  TestWorkspaceDecisionConfigInput,
  UpdateModelProviderInput,
  UpdateUserProfileInput,
  UpdateWorkspaceDecisionConfigInput,
  WorkspaceDecisionConfigItem,
  RuntimeVisibility,
} from "@kova/protocol";
import type {
  AgentChatSession,
  AgentChatTargetKind,
  CustomAgentItem,
  LocalStoreData,
  PiRuntimeInfo,
  RoomAiReplyMode,
  RoomThreadItem,
  RuntimeTokenItem,
  SecretaryModelOverride,
  SettingsSection,
  TaskAsset,
  TaskAssetKind,
  TaskComment,
  TaskItem,
  TaskPriority,
  TaskScope,
  TaskSession,
  TaskStatus,
  TaskViewMode,
  ToolCallTrace,
  WorkbenchTab,
  Workspace,
} from "@/types/workbench";

export type RoomSidePanelTab = "tasks" | "announcement" | "history" | "members" | "settings";

export type RoomRightPanelMode =
  { kind: "tab"; tab: RoomSidePanelTab } | { kind: "thread"; threadId: string } | null;

export interface StreamingDraftState {
  agentName: string;
  agentHandle: string;
  modelLabel?: string;
  content: string;
  thinking?: string;
  toolCalls: ToolCallTrace[];
}

export interface CreateTaskInput {
  roomId?: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority?: TaskPriority;
  dueDate?: string;
  assigneeUserId?: string;
  assigneeName?: string;
}

export type UpdateTaskPatch = Partial<
  Pick<
    TaskItem,
    "title" | "description" | "status" | "priority" | "dueDate" | "assigneeUserId" | "assigneeName"
  >
>;

export function buildInitialTabs(): WorkbenchTab[] {
  return [{ id: "kova", kind: "secretary" }];
}

export interface WorkbenchStoreState {
  // Server-synced data, Auth & Realtime connection
  currentUser: AuthUser | null;
  persistedUserId: string | null;
  authRequired: boolean;
  hasAnyRegisteredUser: boolean;
  store: LocalStoreData | null;
  piInfo: PiRuntimeInfo | null;
  loading: boolean;
  loadError: string | null;
  realtimeConnected: boolean;

  // Navigation & Browser Tabs
  activeWorkspaceId: string;
  lastActiveRoomId: string;
  tabs: WorkbenchTab[];
  activeTabId: string;
  tabHistory: string[];
  historyIndex: number;
  sidebarOpen: boolean;
  settingsSection: SettingsSection;
  roomRightPanelByRoom: Record<string, RoomRightPanelMode | undefined>;
  highlightedRoomMessageByRoom: Record<string, string | undefined>;

  // Task Board / Table UI Preferences (preserved across tab switches & reloads)
  taskViewMode: TaskViewMode;
  taskScope: TaskScope;
  taskSearchQuery: string;
  taskFilterOpen: boolean;
  taskPriorityFilter: TaskPriority | "all";
  createTaskOpen: boolean;
  createTaskStatus: TaskStatus;

  // Chat Runtime State
  autoReplyAi: boolean;
  unreadDividerByRoom: Record<string, { firstMessageId: string; count: number } | undefined>;
  draftsByRoom: Record<string, ComposerValue>;
  streamingByRoom: Record<string, StreamingDraftState>;
  errorByRoom: Record<string, string | null>;
  draftsByRoomThread: Record<string, ComposerValue>;
  streamingByRoomThread: Record<string, StreamingDraftState>;
  loadingByRoomThread: Record<string, boolean>;
  errorByRoomThread: Record<string, string | null>;
  streamingByRoomTeamTask: Record<string, StreamingDraftState>;
  errorByRoomTeamTask: Record<string, string | null>;
  draftsByTaskSession: Record<string, ComposerValue>;
  streamingByTaskSession: Record<string, StreamingDraftState>;
  errorByTaskSession: Record<string, string | null>;
  draftsBySecretary: Record<string, ComposerValue>;
  streamingBySecretary: Record<string, StreamingDraftState>;
  errorBySecretary: Record<string, string | null>;
  draftsByAgentChat: Record<string, ComposerValue>;
  activeAgentSessionByTarget: Record<string, string>;
  streamingByAgentChat: Record<string, StreamingDraftState>;
  errorByAgentChat: Record<string, string | null>;
  secretaryModelByWorkspace: Record<string, SecretaryModelOverride | null>;
  executionPrefsByScope: Record<string, SessionExecutionPreferences>;
  enabledConnectorsByWorkspace: Record<string, string[]>;
  contextUsageByScope: Record<string, ContextUsageSnapshot | null>;
  commandNoticeByScope: Record<string, { tone: "info" | "error"; text: string } | null>;

  // Data, Auth & Realtime Actions
  fetchState: (resetTabs?: boolean) => Promise<void>;
  updateProfile: (
    input: UpdateUserProfileInput
  ) => Promise<{ ok: boolean; user?: AuthUser; error?: string }>;
  logout: () => Promise<void>;
  connectRealtime: () => () => void;
  createWorkspace: (input: { name: string; keyPrefix?: string }) => Promise<void>;
  updateWorkspace: (
    workspaceId: string,
    patch: { name?: string; keyPrefix?: string; description?: string | null }
  ) => Promise<{ ok: boolean; workspace?: Workspace; error?: string }>;
  deleteWorkspace: (workspaceId: string) => Promise<{ ok: boolean; error?: string }>;
  transferWorkspaceOwnership: (
    workspaceId: string,
    targetUserId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  updateWorkspaceMemberRole: (
    workspaceId: string,
    userId: string,
    role: "admin" | "member"
  ) => Promise<{ ok: boolean; error?: string }>;
  removeWorkspaceMember: (
    workspaceId: string,
    userId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  createRoom: (input: {
    name: string;
    description?: string;
    memberUserIds?: string[];
  }) => Promise<void>;
  updateRoom: (
    roomId: string,
    patch: {
      name?: string;
      description?: string | null;
      announcement?: string | null;
      aiReplyMode?: RoomAiReplyMode;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  updateMyRoomPreferences: (
    roomId: string,
    patch: { localWorkingDirectory: string | null }
  ) => Promise<{ ok: boolean; localWorkingDirectory?: string | null; error?: string }>;
  deleteRoom: (roomId: string) => Promise<{ ok: boolean; error?: string }>;
  addRoomMember: (
    roomId: string,
    input:
      | { kind: "custom_agent"; agentId: string }
      | { kind: "local_runtime"; runtimeId: string }
      | { kind: "human"; userId: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  removeRoomMember: (roomId: string, memberId: string) => Promise<{ ok: boolean; error?: string }>;
  sendMessage: (
    roomId: string,
    payload: {
      content: string;
      mentions: string[];
      attachmentFileIds?: string[];
      replyToMessageId?: string;
    }
  ) => Promise<void>;
  deleteRoomMessage: (roomId: string, messageId: string) => Promise<void>;
  markRoomRead: (roomId: string) => Promise<void>;
  clearRoomUnreadDivider: (roomId: string) => void;
  abortStreaming: (roomId: string) => void;
  resetRoom: (roomId: string) => Promise<void>;
  loadRoomThreads: (roomId: string) => Promise<void>;
  loadRoomThreadMessages: (roomId: string, threadId: string) => Promise<void>;
  sendRoomThreadMessage: (
    roomId: string,
    threadId: string,
    content: string,
    attachmentFileIds?: string[]
  ) => Promise<void>;
  abortRoomThreadStreaming: (threadId: string) => void;
  promoteRoomMessageToThread: (
    roomId: string,
    messageId: string
  ) => Promise<{ ok: boolean; thread?: RoomThreadItem; error?: string }>;
  previewRoomThreadShare: (
    roomId: string,
    threadId: string
  ) => Promise<{ ok: boolean; summary?: string; error?: string }>;
  publishRoomThreadShare: (
    roomId: string,
    threadId: string,
    content: string
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteRoomThread: (roomId: string, threadId: string) => Promise<boolean>;
  createTask: (input: CreateTaskInput) => Promise<TaskItem | null>;
  updateTask: (taskId: string, patch: UpdateTaskPatch) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;
  reorderTasks: (
    sourceTaskId: string,
    targetTaskId: string,
    position: "before" | "after"
  ) => Promise<void>;
  addTaskComment: (taskId: string, content: string) => Promise<TaskComment | null>;
  startTaskSession: (
    task: TaskItem,
    options?: { agentId?: string | null; runtimeId?: string | null }
  ) => Promise<void>;
  createAndOpenTaskSession: (
    task: TaskItem,
    options?: {
      title?: string;
      autoTransitionStatus?: boolean;
      agentId?: string | null;
      runtimeId?: string | null;
    }
  ) => Promise<TaskSession | null>;
  sendTaskSessionMessage: (
    sessionId: string,
    content: string,
    attachmentFileIds?: string[]
  ) => Promise<void>;
  abortTaskSessionStreaming: (sessionId: string) => void;
  deleteTaskSession: (sessionId: string) => Promise<boolean>;
  addTaskAsset: (
    taskId: string,
    input: {
      sessionId?: string;
      kind: TaskAssetKind;
      title: string;
      pathOrUrl?: string;
      content?: string;
      sourceTool?: string;
    }
  ) => Promise<TaskAsset | null>;
  deleteTaskAsset: (taskId: string, assetId: string) => Promise<void>;
  refreshRuntimes: () => Promise<void>;
  createRuntimeToken: (
    name?: string
  ) => Promise<{ rawToken: string; token: RuntimeTokenItem } | null>;
  revokeRuntimeToken: (tokenId: string) => Promise<void>;
  deleteRuntimeMachine: (machineId: string) => Promise<void>;
  updateRuntimeMachineVisibility: (
    machineId: string,
    visibility: RuntimeVisibility
  ) => Promise<{ ok: boolean; error?: string }>;
  wakeCloudSandbox: (workspaceId: string) => Promise<{ ok: boolean; error?: string }>;
  stopCloudSandbox: (
    workspaceId: string,
    targetUserId?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  reapCloudSandboxes: (
    workspaceId: string
  ) => Promise<{ ok: boolean; released?: number; reconciled?: number; error?: string }>;
  updateTaskSessionRuntime: (
    sessionId: string,
    runtimeId: string | null,
    options?: { agentId?: string | null; agentName?: string }
  ) => Promise<void>;
  sendSecretaryMessage: (
    workspaceId: string,
    content: string,
    attachmentFileIds?: string[]
  ) => Promise<void>;
  abortSecretaryStreaming: (workspaceId: string) => void;
  resetSecretary: (workspaceId: string) => Promise<void>;
  createCustomAgent: (input: {
    name: string;
    handle?: string;
    role?: string;
    systemPrompt?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }) => Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }>;
  updateCustomAgent: (
    agentId: string,
    patch: {
      name?: string;
      role?: string;
      systemPrompt?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
    }
  ) => Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }>;
  requestAgentShare: (
    agentId: string
  ) => Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }>;
  reviewAgentShare: (
    agentId: string,
    decision: "approve" | "reject",
    reason?: string
  ) => Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }>;
  unshareAgent: (
    agentId: string
  ) => Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }>;
  deleteCustomAgent: (agentId: string) => Promise<void>;
  setActiveAgentSession: (targetKey: string, sessionId: string) => void;
  createAgentChatSession: (
    workspaceId: string,
    targetKey: string,
    options?:
      | string
      | {
          title?: string;
          workingDirectory?: string | null;
          forceNew?: boolean;
        }
  ) => Promise<AgentChatSession | null>;
  updateAgentChatSessionWorkingDirectory: (
    sessionId: string,
    targetKey: string,
    workingDirectory: string | null
  ) => Promise<{ ok: boolean; session?: AgentChatSession; error?: string }>;
  sendAgentChatMessage: (
    workspaceId: string,
    targetKey: string,
    content: string,
    attachmentFileIds?: string[],
    sessionId?: string
  ) => Promise<void>;
  abortAgentChatStreaming: (workspaceId: string, targetKey: string, sessionId?: string) => void;
  deleteAgentChatSession: (targetKey: string, sessionId: string) => Promise<boolean>;
  resetAgentChat: (workspaceId: string, targetKey: string, sessionId?: string) => Promise<void>;
  refreshProviders: (workspaceId?: string) => Promise<void>;
  createModelProvider: (
    input: CreateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  updateModelProvider: (
    providerId: string,
    input: UpdateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  deleteModelProvider: (providerId: string) => Promise<{ ok: boolean; error?: string }>;
  testModelProvider: (
    providerId: string,
    modelId?: string,
    options?: { deepCheck?: boolean }
  ) => Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }>;
  testDraftModelProvider: (
    input: TestDraftProviderInput
  ) => Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }>;
  discoverProviderModels: (
    input: DiscoverProviderModelsInput
  ) => Promise<DiscoverProviderModelsResult>;
  refreshDecisionConfig: (workspaceId?: string) => Promise<void>;
  updateDecisionConfig: (
    input: UpdateWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; error?: string; config?: WorkspaceDecisionConfigItem }>;
  testDecisionConfig: (
    input: TestWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; result?: DecisionTestResult; error?: string }>;

  // Navigation & Tab Actions
  selectWorkspace: (workspaceId: string) => void;
  selectTab: (tabId: string) => void;
  openSecretaryTab: () => void;
  openSettingsTab: (section?: SettingsSection) => void;
  setSettingsSection: (section: SettingsSection) => void;
  openRoomTab: (roomId: string) => void;
  setRoomRightPanel: (roomId: string, mode: RoomRightPanelMode) => void;
  openRoomThread: (roomId: string, threadId: string) => void;
  openRoomThreadTab: (roomId: string, threadId: string) => void;
  jumpToRoomMessage: (roomId: string, messageId: string) => void;
  openAgentTab: (targetKind: AgentChatTargetKind, targetId: string, sessionId?: string) => void;
  openBoardTab: () => void;
  openFilesTab: () => void;
  refreshFiles: (workspaceId?: string) => Promise<void>;
  deleteWorkspaceFile: (fileId: string) => Promise<void>;
  openRuntimesTab: () => void;
  openTaskTab: (task: TaskItem) => void;
  openTaskSessionTab: (task: TaskItem, sessionId: string) => void;
  closeTab: (tabId: string, options?: { force?: boolean }) => void;
  reorderTabs: (sourceTabId: string, targetTabId: string, position: "before" | "after") => void;
  goBack: () => void;
  goForward: () => void;
  toggleSidebar: () => void;
  sendTaskToChat: (task: TaskItem) => void;

  // Prompt Bar, Execution Preferences, Connectors & Pi Commands
  setScopeExecutionPrefs: (scopeKey: string, patch: Partial<SessionExecutionPreferences>) => void;
  toggleScopeConnector: (
    scopeKey: string,
    surface: ExecutionSurface,
    workspaceId: string,
    connectorId: string,
    enabled: boolean
  ) => void;
  toggleWorkspaceConnector: (
    workspaceId: string,
    connectorId: string,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string }> | void;
  runPiCommand: (params: {
    command: "compact" | "session";
    scopeType: ExecutionSurface;
    scopeId: string;
    workspaceId: string;
    customInstructions?: string;
  }) => Promise<boolean>;
  clearCommandNotice: (scopeKey: string) => void;

  // Task UI & Chat Draft Actions
  setTaskViewMode: (mode: TaskViewMode) => void;
  setTaskScope: (scope: TaskScope) => void;
  setTaskSearchQuery: (query: string) => void;
  toggleTaskFilter: () => void;
  setTaskPriorityFilter: (priority: TaskPriority | "all") => void;
  openCreateTaskDialog: (status?: TaskStatus) => void;
  setCreateTaskOpen: (open: boolean) => void;
  setCreateTaskStatus: (status: TaskStatus) => void;
  toggleAutoReplyAi: () => void;
  setRoomDraft: (roomId: string, value: ComposerValue) => void;
  setRoomThreadDraft: (threadId: string, value: ComposerValue) => void;
  setTaskSessionDraft: (sessionId: string, value: ComposerValue) => void;
  setSecretaryDraft: (workspaceId: string, value: ComposerValue) => void;
  setAgentChatDraft: (targetKey: string, value: ComposerValue) => void;
  setSecretaryModelOverride: (workspaceId: string, override: SecretaryModelOverride | null) => void;
}

export type WorkbenchSet = StoreApi<WorkbenchStoreState>["setState"];
export type WorkbenchGet = StoreApi<WorkbenchStoreState>["getState"];
