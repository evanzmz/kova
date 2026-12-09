import type { WorkspaceFileItem } from "@kova/protocol";
import type {
  AgentChatMessageItem,
  AgentChatSession,
  ChatMessageItem,
  CustomAgentItem,
  Room,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  SecretaryMessageItem,
  TaskAsset,
  TaskItem,
  TaskSession,
  ToolCallTrace,
  Workspace,
} from "@/types/workbench";

export interface ActiveRunSnapshot {
  scopeKey: string;
  scopeType:
    "room" | "room_thread" | "room_team_task" | "task_session" | "secretary" | "agent_chat";
  targetId: string;
  ownerUserId?: string;
  agentName: string;
  agentHandle: string;
  modelLabel?: string;
  startedAt: string;
}

export type WorkbenchRealtimeEvent =
  | {
      type: "workspace_created";
      workspace: Workspace;
      defaultRoom: Room;
      welcomeMessage?: ChatMessageItem;
    }
  | { type: "workspace_updated"; workspace: Workspace }
  | { type: "workspace_deleted"; workspaceId: string }
  | { type: "workspace_member_removed"; workspaceId: string; userId: string }
  | { type: "connectors_changed"; workspaceId: string; enabledConnectorIds: string[] }
  | { type: "room_created"; room: Room }
  | { type: "room_updated"; room: Room }
  | { type: "room_deleted"; workspaceId: string; roomId: string }
  | {
      type: "room_user_preference_updated";
      workspaceId: string;
      roomId: string;
      userId: string;
      localWorkingDirectory: string | null;
    }
  | { type: "room_reset"; roomId: string }
  | { type: "room_message_added"; roomId: string; message: ChatMessageItem }
  | { type: "room_message_deleted"; roomId: string; messageId: string }
  | {
      type: "room_stream_start";
      roomId: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | { type: "room_stream_delta"; roomId: string; text: string }
  | { type: "room_stream_thinking"; roomId: string; text: string }
  | { type: "room_stream_tool"; roomId: string; trace: ToolCallTrace }
  | { type: "room_stream_end"; roomId: string; error?: string }
  | { type: "room_thread_created"; roomId: string; thread: RoomThreadItem }
  | { type: "room_thread_updated"; roomId: string; thread: RoomThreadItem }
  | { type: "room_thread_deleted"; roomId: string; threadId: string }
  | {
      type: "room_thread_message_added";
      roomId: string;
      threadId: string;
      userId?: string;
      message: RoomThreadMessageItem;
    }
  | {
      type: "room_thread_stream_start";
      roomId: string;
      threadId: string;
      userId?: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | {
      type: "room_thread_stream_delta";
      roomId: string;
      threadId: string;
      userId?: string;
      text: string;
    }
  | {
      type: "room_thread_stream_thinking";
      roomId: string;
      threadId: string;
      userId?: string;
      text: string;
    }
  | {
      type: "room_thread_stream_tool";
      roomId: string;
      threadId: string;
      userId?: string;
      trace: ToolCallTrace;
    }
  | {
      type: "room_thread_stream_end";
      roomId: string;
      threadId: string;
      userId?: string;
      error?: string;
    }
  | {
      type: "room_team_task_created";
      roomId: string;
      threadId: string;
      userId?: string;
      task: RoomTeamTaskItem;
    }
  | {
      type: "room_team_task_updated";
      roomId: string;
      threadId: string;
      userId?: string;
      task: RoomTeamTaskItem;
    }
  | {
      type: "room_team_task_stream_start";
      roomId: string;
      threadId: string;
      taskId: string;
      userId?: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | {
      type: "room_team_task_stream_delta";
      roomId: string;
      threadId: string;
      taskId: string;
      userId?: string;
      text: string;
    }
  | {
      type: "room_team_task_stream_thinking";
      roomId: string;
      threadId: string;
      taskId: string;
      userId?: string;
      text: string;
    }
  | {
      type: "room_team_task_stream_tool";
      roomId: string;
      threadId: string;
      taskId: string;
      userId?: string;
      trace: ToolCallTrace;
    }
  | {
      type: "room_team_task_stream_end";
      roomId: string;
      threadId: string;
      taskId: string;
      userId?: string;
      error?: string;
    }
  | { type: "task_created"; task: TaskItem }
  | { type: "task_updated"; task: TaskItem }
  | { type: "task_deleted"; taskId: string }
  | { type: "tasks_reordered"; workspaceId: string; orderedTaskIds: string[] }
  | { type: "task_session_created"; userId?: string; session: TaskSession; task: TaskItem }
  | {
      type: "task_session_message_added";
      userId?: string;
      sessionId: string;
      message: ChatMessageItem;
    }
  | {
      type: "task_session_stream_start";
      userId?: string;
      sessionId: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | { type: "task_session_stream_delta"; userId?: string; sessionId: string; text: string }
  | { type: "task_session_stream_thinking"; userId?: string; sessionId: string; text: string }
  | { type: "task_session_stream_tool"; userId?: string; sessionId: string; trace: ToolCallTrace }
  | { type: "task_session_stream_end"; userId?: string; sessionId: string; error?: string }
  | {
      type: "task_session_deleted";
      workspaceId: string;
      userId?: string;
      taskId: string;
      sessionId: string;
    }
  | { type: "task_asset_added"; task: TaskItem; asset: TaskAsset }
  | { type: "task_asset_deleted"; task: TaskItem; assetId: string }
  | {
      type: "runtimes_changed";
      workspaceId: string;
      machineId?: string;
      userId?: string;
      isCloudSandbox?: boolean;
    }
  | {
      type: "providers_changed";
      workspaceId: string;
      scope?: "workspace" | "user";
      ownerUserId?: string;
    }
  | { type: "decision_config_changed"; workspaceId: string }
  | { type: "workspace_members_changed"; workspaceId: string }
  | { type: "secretary_reset"; workspaceId: string; userId?: string }
  | {
      type: "secretary_message_added";
      workspaceId: string;
      userId?: string;
      message: SecretaryMessageItem;
    }
  | {
      type: "secretary_stream_start";
      workspaceId: string;
      userId?: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | { type: "secretary_stream_delta"; workspaceId: string; userId?: string; text: string }
  | { type: "secretary_stream_thinking"; workspaceId: string; userId?: string; text: string }
  | { type: "secretary_stream_tool"; workspaceId: string; userId?: string; trace: ToolCallTrace }
  | { type: "secretary_stream_end"; workspaceId: string; userId?: string; error?: string }
  | { type: "file_added"; file: WorkspaceFileItem }
  | { type: "file_deleted"; workspaceId: string; fileId: string }
  | { type: "agent_created"; agent: CustomAgentItem }
  | { type: "agent_updated"; agent: CustomAgentItem }
  | { type: "agent_deleted"; workspaceId: string; agentId: string }
  | {
      type: "agent_chat_session_created";
      workspaceId: string;
      userId?: string;
      session: AgentChatSession;
    }
  | {
      type: "agent_chat_session_updated";
      workspaceId: string;
      userId?: string;
      session: AgentChatSession;
    }
  | {
      type: "agent_chat_session_deleted";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId: string;
    }
  | {
      type: "agent_chat_reset";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
    }
  | {
      type: "agent_chat_message_added";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      message: AgentChatMessageItem;
    }
  | {
      type: "agent_chat_stream_start";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      agentName: string;
      agentHandle: string;
      modelLabel?: string;
    }
  | {
      type: "agent_chat_stream_delta";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      text: string;
    }
  | {
      type: "agent_chat_stream_thinking";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      text: string;
    }
  | {
      type: "agent_chat_stream_tool";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      trace: ToolCallTrace;
    }
  | {
      type: "agent_chat_stream_end";
      workspaceId: string;
      userId?: string;
      targetKey: string;
      sessionId?: string;
      error?: string;
    };

export type { DaemonStreamEvent } from "@kova/protocol";
