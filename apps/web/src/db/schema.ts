import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  AgentRunExecutionConfig,
  MessageAttachment,
  ModelDefinitionItem,
  ProviderStoredCompatConfig,
  RuntimeModelOption,
  RuntimeReasoningOptions,
  TeamMemberSnapshot,
} from "@kova/protocol";
import type { MessageReplyPreview, RoomMember, ToolCallTrace } from "@/types/workbench";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  handle: text("handle").notNull().unique(),
  name: text("name").notNull(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  tokenVersion: integer("token_version").notNull().default(1),
  avatarText: text("avatar_text").notNull(),
  avatarTone: text("avatar_tone").notNull().default("neutral"),
  avatar: text("avatar"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    prevTokenHash: text("prev_token_hash"),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("auth_sessions_user_idx").on(table.userId),
    index("auth_sessions_prev_token_idx").on(table.prevTokenHash),
  ]
);

/**
 * Reserved OAuth account linkage table (GitHub / DingTalk / Feishu in V2).
 */
export const oauthAccounts = pgTable(
  "oauth_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("oauth_accounts_provider_acct_idx").on(table.provider, table.providerAccountId),
    index("oauth_accounts_user_idx").on(table.userId),
  ]
);

export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    role: text("role").notNull().default("member"), // "admin" | "member"
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("workspace_invites_workspace_idx").on(table.workspaceId)]
);

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  description: text("description"),
  enabledConnectorIds: jsonb("enabled_connector_ids").$type<string[]>(),
  taskCounter: integer("task_counter").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("workspace_members_ws_user_idx").on(table.workspaceId, table.userId)]
);

export const agents = pgTable(
  "agents",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id"),
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    role: text("role"),
    systemPrompt: text("system_prompt"),
    provider: text("provider"),
    model: text("model"),
    avatarText: text("avatar_text").notNull().default("Pi"),
    avatarTone: text("avatar_tone").notNull().default("violet"),
    isDefault: boolean("is_default").notNull().default(false),
    shareStatus: text("share_status").notNull().default("private"), // "private" | "pending" | "approved" | "rejected"
    shareRequestedAt: timestamp("share_requested_at", { withTimezone: true }),
    shareReviewedByUserId: text("share_reviewed_by_user_id"),
    shareReviewedAt: timestamp("share_reviewed_at", { withTimezone: true }),
    shareRejectReason: text("share_reject_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("agents_ws_handle_idx").on(table.workspaceId, table.handle)]
);

export const rooms = pgTable(
  "rooms",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id"),
    isDefault: boolean("is_default").notNull().default(false),
    name: text("name").notNull(),
    description: text("description"),
    announcement: text("announcement"),
    aiReplyMode: text("ai_reply_mode").notNull().default("mention"), // "mention" | "auto"
    members: jsonb("members").$type<RoomMember[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("rooms_workspace_idx").on(table.workspaceId)]
);

export const roomMessages = pgTable(
  "room_messages",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    senderHandle: text("sender_handle").notNull(),
    senderKind: text("sender_kind").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    mentions: jsonb("mentions").$type<string[]>(),
    attachments: jsonb("attachments").$type<MessageAttachment[]>(),
    toolCalls: jsonb("tool_calls").$type<ToolCallTrace[]>(),
    replyToMessageId: text("reply_to_message_id"),
    replyToPreview: jsonb("reply_to_preview").$type<MessageReplyPreview>(),
    messageType: text("message_type").notNull().default("chat"), // "chat" | "thread_card" | "thread_summary"
    threadId: text("thread_id"),
    modelLabel: text("model_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("room_messages_room_created_idx").on(table.roomId, table.createdAt)]
);

export const roomThreads = pgTable(
  "room_threads",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("single"), // "single" | "team"
    title: text("title").notNull(),
    triggerMessageId: text("trigger_message_id").notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdByName: text("created_by_name").notNull(),
    agentMemberId: text("agent_member_id").notNull(),
    agentName: text("agent_name").notNull(),
    agentHandle: text("agent_handle").notNull(),
    agentSource: text("agent_source"),
    brandHint: text("brand_hint"),
    avatarText: text("avatar_text"),
    avatarTone: text("avatar_tone"),
    runtimeId: text("runtime_id"),
    workingDirectory: text("working_directory"),
    routingEngine: text("routing_engine"),
    routingReason: text("routing_reason"),
    scopeKey: text("scope_key").notNull().unique(),
    originalGoal: text("original_goal"),
    teamMembers: jsonb("team_members").$type<TeamMemberSnapshot[]>(),
    teamPhase: text("team_phase"), // "planning" | "executing" | "reviewing" | "waiting_human" | "completed" | "failed" | "cancelled"
    captainRoundCount: integer("captain_round_count").notNull().default(0),
    captainWakePending: boolean("captain_wake_pending").notNull().default(false),
    status: text("status").notNull().default("running"), // "running" | "completed" | "failed" | "cancelled"
    statusSummary: text("status_summary"),
    sharedMessageId: text("shared_message_id"),
    sharedAt: timestamp("shared_at", { withTimezone: true }),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("room_threads_room_updated_idx").on(table.roomId, table.updatedAt),
    index("room_threads_workspace_idx").on(table.workspaceId),
  ]
);

export const roomTeamTasks = pgTable(
  "room_team_tasks",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => roomThreads.id, { onDelete: "cascade" }),
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    title: text("title").notNull(),
    brief: text("brief").notNull(),
    dependsOn: jsonb("depends_on").$type<string[]>().notNull().default([]),
    assigneeMemberId: text("assignee_member_id").notNull(),
    assigneeName: text("assignee_name").notNull(),
    assigneeHandle: text("assignee_handle").notNull(),
    assigneeSource: text("assignee_source"),
    brandHint: text("brand_hint"),
    avatarText: text("avatar_text"),
    avatarTone: text("avatar_tone"),
    runtimeId: text("runtime_id"),
    workingDirectory: text("working_directory"),
    scopeKey: text("scope_key").notNull().unique(),
    status: text("status").notNull().default("pending"), // "pending" | "queued" | "running" | "completed" | "failed" | "blocked" | "cancelled"
    statusSummary: text("status_summary"),
    resultSummary: text("result_summary"),
    artifactPaths: jsonb("artifact_paths").$type<string[]>(),
    attempt: integer("attempt").notNull().default(0),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("room_team_tasks_thread_seq_idx").on(table.threadId, table.seq),
    index("room_team_tasks_room_idx").on(table.roomId),
  ]
);

export const roomThreadMessages = pgTable(
  "room_thread_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => roomThreads.id, { onDelete: "cascade" }),
    teamTaskId: text("team_task_id").references(() => roomTeamTasks.id, { onDelete: "cascade" }),
    messageKind: text("message_kind").notNull().default("chat"), // "chat" | "plan" | "handoff" | "synthesis"
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    senderHandle: text("sender_handle").notNull(),
    senderKind: text("sender_kind").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    attachments: jsonb("attachments").$type<MessageAttachment[]>(),
    toolCalls: jsonb("tool_calls").$type<ToolCallTrace[]>(),
    modelLabel: text("model_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("room_thread_messages_thread_created_idx").on(table.threadId, table.createdAt)]
);

export const roomReadStates = pgTable(
  "room_read_states",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("room_read_states_room_user_idx").on(table.roomId, table.userId)]
);

export const roomUserPreferences = pgTable(
  "room_user_preferences",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    localWorkingDirectory: text("local_working_directory"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.userId] }),
    index("room_user_preferences_ws_user_idx").on(table.workspaceId, table.userId),
  ]
);

export const tasks = pgTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: text("room_id").notNull(),
    createdByUserId: text("created_by_user_id"),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("backlog"),
    priority: text("priority").notNull().default("medium"),
    dueDate: text("due_date"),
    assigneeUserId: text("assignee_user_id"),
    assigneeName: text("assignee_name").notNull(),
    assigneeInitial: text("assignee_initial").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("tasks_workspace_sort_idx").on(table.workspaceId, table.sortOrder),
    uniqueIndex("tasks_ws_code_idx").on(table.workspaceId, table.code),
  ]
);

export const taskActivities = pgTable(
  "task_activities",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorName: text("actor_name").notNull(),
    actorInitial: text("actor_initial").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("task_activities_task_created_idx").on(table.taskId, table.createdAt)]
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    authorInitial: text("author_initial").notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("task_comments_task_created_idx").on(table.taskId, table.createdAt)]
);

export const taskSessions = pgTable(
  "task_sessions",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id"),
    title: text("title").notNull(),
    agentId: text("agent_id"),
    agentName: text("agent_name").notNull().default("Kova"),
    modelLabel: text("model_label"),
    runtimeId: text("runtime_id"),
    workingDirectory: text("working_directory"),
    externalSessionId: text("external_session_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("task_sessions_task_updated_idx").on(table.taskId, table.updatedAt),
    index("task_sessions_workspace_owner_idx").on(table.workspaceId, table.createdByUserId),
  ]
);

export const taskSessionMessages = pgTable(
  "task_session_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => taskSessions.id, { onDelete: "cascade" }),
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    senderHandle: text("sender_handle").notNull(),
    senderKind: text("sender_kind").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    mentions: jsonb("mentions").$type<string[]>(),
    attachments: jsonb("attachments").$type<MessageAttachment[]>(),
    toolCalls: jsonb("tool_calls").$type<ToolCallTrace[]>(),
    modelLabel: text("model_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("task_session_messages_session_created_idx").on(table.sessionId, table.createdAt),
  ]
);

export const taskAssets = pgTable(
  "task_assets",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => taskSessions.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    pathOrUrl: text("path_or_url"),
    content: text("content"),
    sourceTool: text("source_tool"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("task_assets_task_created_idx").on(table.taskId, table.createdAt)]
);

/**
 * Lightweight PostgreSQL pointer mapping each Kova conversation scope to a Harness CLI session ID.
 * The full session transcript JSONL lives inside the sandbox's mounted RustFS / user volume
 * (`/kova/user/sessions/<externalSessionId>.jsonl`), keeping PostgreSQL lean and fast.
 * scopeKey format: "room:<roomId>", "task-session:<sessionId>", or "secretary:<workspaceId>:<userId>".
 */
export const harnessSessions = pgTable(
  "harness_sessions",
  {
    scopeKey: text("scope_key").primaryKey(),
    scopeType: text("scope_type").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    externalSessionId: text("external_session_id").notNull(),
    workingDirectory: text("working_directory"),
    lastModelLabel: text("last_model_label"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("harness_sessions_workspace_idx").on(table.workspaceId)]
);

export const runtimeTokens = pgTable(
  "runtime_tokens",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerUserId: text("owner_user_id"),
    name: text("name").notNull(),
    tokenPrefix: text("token_prefix").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("runtime_tokens_workspace_idx").on(table.workspaceId),
    index("runtime_tokens_owner_idx").on(table.workspaceId, table.ownerUserId),
  ]
);

export const runtimeMachines = pgTable(
  "runtime_machines",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tokenId: text("token_id").references(() => runtimeTokens.id, { onDelete: "set null" }),
    ownerUserId: text("owner_user_id"),
    visibility: text("visibility").notNull().default("private"), // "private" | "shared"
    kind: text("kind").notNull().default("local"),
    name: text("name").notNull(),
    hostname: text("hostname"),
    os: text("os"),
    arch: text("arch"),
    cwd: text("cwd"),
    cliVersion: text("cli_version"),
    status: text("status").notNull().default("offline"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("runtime_machines_workspace_idx").on(table.workspaceId)]
);

export const agentRuntimes = pgTable(
  "agent_runtimes",
  {
    id: text("id").primaryKey(),
    machineId: text("machine_id")
      .notNull()
      .references(() => runtimeMachines.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    displayName: text("display_name").notNull(),
    binaryPath: text("binary_path"),
    version: text("version"),
    defaultModel: text("default_model"),
    models: jsonb("models").$type<RuntimeModelOption[]>(),
    sessionReasoning: jsonb("session_reasoning").$type<RuntimeReasoningOptions>(),
    status: text("status").notNull().default("online"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_runtimes_machine_idx").on(table.machineId),
    uniqueIndex("agent_runtimes_machine_provider_idx").on(table.machineId, table.provider),
  ]
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id"),
    machineId: text("machine_id")
      .notNull()
      .references(() => runtimeMachines.id, { onDelete: "cascade" }),
    runtimeId: text("runtime_id")
      .notNull()
      .references(() => agentRuntimes.id, { onDelete: "cascade" }),
    scopeType: text("scope_type").notNull(),
    scopeId: text("scope_id").notNull(),
    taskId: text("task_id"),
    triggerMessageId: text("trigger_message_id"),
    status: text("status").notNull().default("queued"),
    prompt: text("prompt").notNull(),
    executionConfig: jsonb("execution_config").$type<AgentRunExecutionConfig>(),
    externalSessionId: text("external_session_id"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("agent_runs_machine_status_idx").on(table.machineId, table.status, table.createdAt),
    index("agent_runs_scope_idx").on(table.scopeType, table.scopeId),
  ]
);

export const modelProviders = pgTable(
  "model_providers",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    scope: text("scope").notNull().default("workspace"), // "workspace" | "user"
    ownerUserId: text("owner_user_id"),
    scopeOwnerKey: text("scope_owner_key").notNull().default("workspace"), // "workspace" | <userId>
    providerKey: text("provider_key").notNull(),
    preset: text("preset").notNull().default("custom-openai"),
    name: text("name").notNull(),
    api: text("api").notNull().default("openai-completions"),
    baseUrl: text("base_url").notNull(),
    encryptedApiKey: text("encrypted_api_key").notNull(),
    apiKeyMasked: text("api_key_masked").notNull(),
    compatConfig: jsonb("compat_config").$type<ProviderStoredCompatConfig>(),
    models: jsonb("models").$type<ModelDefinitionItem[]>().notNull().default([]),
    defaultModelId: text("default_model_id"),
    enabled: boolean("enabled").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastTestStatus: text("last_test_status"),
    lastTestMessage: text("last_test_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("model_providers_workspace_idx").on(table.workspaceId),
    index("model_providers_owner_idx").on(table.workspaceId, table.ownerUserId),
    uniqueIndex("model_providers_ws_owner_key_idx").on(
      table.workspaceId,
      table.scopeOwnerKey,
      table.providerKey
    ),
  ]
);

export const workspaceDecisionConfigs = pgTable("workspace_decision_configs", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("text_llm"), // "text_llm" | "system_one"
  textProviderId: text("text_provider_id"),
  textModelId: text("text_model_id"),
  systemOnePreset: text("system_one_preset").notNull().default("typesafe"), // "typesafe" | "vercel-gateway" | "custom"
  systemOneBaseUrl: text("system_one_base_url").notNull().default("https://api.typesafe.ai"),
  systemOneEncryptedApiKey: text("system_one_encrypted_api_key"),
  systemOneApiKeyMasked: text("system_one_api_key_masked"),
  systemOneModelId: text("system_one_model_id").notNull().default("jev-latest"),
  confidenceThreshold: integer("confidence_threshold").notNull().default(75),
  lowConfidencePolicy: text("low_confidence_policy").notNull().default("fallback_text"), // "fallback_text" | "thread" | "inline"
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
  lastTestStatus: text("last_test_status"),
  lastTestMessage: text("last_test_message"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const secretaryMessages = pgTable(
  "secretary_messages",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().default("user-me"),
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    senderHandle: text("sender_handle").notNull(),
    senderKind: text("sender_kind").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    attachments: jsonb("attachments").$type<MessageAttachment[]>(),
    toolCalls: jsonb("tool_calls").$type<ToolCallTrace[]>(),
    modelLabel: text("model_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("secretary_messages_ws_user_created_idx").on(
      table.workspaceId,
      table.userId,
      table.createdAt
    ),
  ]
);

/**
 * Direct 1-on-1 chat sessions with either a user-created custom agent (`custom:<agentId>`)
 * or a connected local CLI runtime (`runtime:<runtimeId>`), isolated per `(workspaceId, userId)`.
 */
export const agentChatSessions = pgTable(
  "agent_chat_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().default("user-me"),
    targetKey: text("target_key").notNull(),
    title: text("title").notNull(),
    workingDirectory: text("working_directory"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_chat_sessions_ws_user_target_updated_idx").on(
      table.workspaceId,
      table.userId,
      table.targetKey,
      table.updatedAt
    ),
  ]
);

/**
 * Direct 1-on-1 chat messages with either a user-created custom agent (`custom:<agentId>`)
 * or a connected local CLI runtime (`runtime:<runtimeId>`), isolated per `(workspaceId, userId)`.
 */
export const agentChatMessages = pgTable(
  "agent_chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").references(() => agentChatSessions.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().default("user-me"),
    targetKey: text("target_key").notNull(),
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    senderHandle: text("sender_handle").notNull(),
    senderKind: text("sender_kind").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    attachments: jsonb("attachments").$type<MessageAttachment[]>(),
    toolCalls: jsonb("tool_calls").$type<ToolCallTrace[]>(),
    modelLabel: text("model_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_chat_messages_session_created_idx").on(table.sessionId, table.createdAt),
    index("agent_chat_messages_ws_user_target_idx").on(
      table.workspaceId,
      table.userId,
      table.targetKey,
      table.createdAt
    ),
  ]
);

/**
 * Persistent CubeSandbox (or compatible provider) volumes mapped to user private
 * (`/kova/user`) and workspace shared (`/kova/workspace`) storage scopes.
 */
export const sandboxVolumes = pgTable(
  "sandbox_volumes",
  {
    id: text("id").primaryKey(),
    scopeType: text("scope_type").notNull(), // "user" | "workspace"
    scopeId: text("scope_id").notNull(),
    provider: text("provider").notNull().default("cubesandbox"),
    externalVolumeId: text("external_volume_id").notNull(),
    volumeName: text("volume_name").notNull(),
    driver: text("driver"),
    mountPath: text("mount_path").notNull(),
    status: text("status").notNull().default("ready"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sandbox_volumes_provider_scope_idx").on(
      table.provider,
      table.scopeType,
      table.scopeId
    ),
  ]
);

/**
 * Managed cloud sandbox MicroVM instances per `(workspaceId, userId)`.
 * Each sandbox mounts the user's private volume + workspace shared volume and runs `kova-runtime` (Method B).
 */
export const sandboxInstances = pgTable(
  "sandbox_instances",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    provider: text("provider").notNull().default("cubesandbox"),
    externalSandboxId: text("external_sandbox_id").notNull(),
    templateId: text("template_id"),
    machineId: text("machine_id").references(() => runtimeMachines.id, { onDelete: "set null" }),
    tokenId: text("token_id").references(() => runtimeTokens.id, { onDelete: "set null" }),
    userVolumeId: text("user_volume_id").references(() => sandboxVolumes.id, {
      onDelete: "set null",
    }),
    workspaceVolumeId: text("workspace_volume_id").references(() => sandboxVolumes.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("starting"), // "starting" | "running" | "paused" | "stopped" | "error"
    lastError: text("last_error"),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sandbox_instances_ws_user_provider_idx").on(
      table.workspaceId,
      table.userId,
      table.provider
    ),
    index("sandbox_instances_machine_idx").on(table.machineId),
  ]
);

/**
 * Persistent metadata for workspace uploaded attachments (`uploads/`) and Agent-produced
 * deliverables (`artifacts/`). Actual binary payloads live in `@kova/storage` (RustFS S3 / local-fs)
 * and are mounted at `/kova/workspace/{uploads,artifacts}` inside Cloud Harness Sandboxes.
 */
export const workspaceFiles = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    kind: text("kind").notNull().default("upload"), // "upload" | "artifact"
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull().default(0),
    storageKey: text("storage_key").notNull(),
    sandboxPath: text("sandbox_path").notNull(),
    driver: text("driver").notNull().default("local-fs"),
    roomId: text("room_id").references(() => rooms.id, { onDelete: "set null" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    sessionId: text("session_id").references(() => taskSessions.id, { onDelete: "set null" }),
    messageId: text("message_id"),
    runId: text("run_id"),
    sourceTool: text("source_tool"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("files_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("files_workspace_kind_idx").on(table.workspaceId, table.kind),
    index("files_message_idx").on(table.messageId),
    index("files_task_idx").on(table.taskId),
    index("files_run_idx").on(table.runId),
  ]
);
