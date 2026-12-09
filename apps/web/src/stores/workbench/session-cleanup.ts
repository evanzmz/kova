import {
  activeAgentChatAbortControllers,
  activeRoomTeamTaskAbortControllers,
  activeRoomThreadAbortControllers,
  activeTaskSessionAbortControllers,
} from "./sse-client";
import type { WorkbenchGet, WorkbenchSet } from "./types";

export function pruneTaskSessionFromStore(
  set: WorkbenchSet,
  get: WorkbenchGet,
  sessionId: string
): void {
  activeTaskSessionAbortControllers.get(sessionId)?.abort();
  activeTaskSessionAbortControllers.delete(sessionId);
  get().closeTab(`task-session:${sessionId}`, { force: true });

  set((state) => {
    const nextStreaming = { ...state.streamingByTaskSession };
    delete nextStreaming[sessionId];
    const nextErrors = { ...state.errorByTaskSession };
    delete nextErrors[sessionId];
    const nextDrafts = { ...state.draftsByTaskSession };
    delete nextDrafts[sessionId];

    return {
      streamingByTaskSession: nextStreaming,
      errorByTaskSession: nextErrors,
      draftsByTaskSession: nextDrafts,
      store: state.store
        ? {
            ...state.store,
            taskSessions: (state.store.taskSessions ?? []).filter((s) => s.id !== sessionId),
          }
        : state.store,
    };
  });
}

export function pruneRoomThreadFromStore(
  set: WorkbenchSet,
  get: WorkbenchGet,
  roomId: string,
  threadId: string
): void {
  activeRoomThreadAbortControllers.get(threadId)?.abort();
  activeRoomThreadAbortControllers.delete(threadId);

  const teamTaskIds = (get().store?.teamTasksByThread?.[threadId] ?? []).map((t) => t.id);
  for (const taskId of teamTaskIds) {
    activeRoomTeamTaskAbortControllers.get(taskId)?.abort();
    activeRoomTeamTaskAbortControllers.delete(taskId);
  }

  get().closeTab(`room-thread:${threadId}`, { force: true });

  set((state) => {
    const nextThreadStreaming = { ...state.streamingByRoomThread };
    delete nextThreadStreaming[threadId];
    const nextThreadErrors = { ...state.errorByRoomThread };
    delete nextThreadErrors[threadId];
    const nextThreadLoading = { ...state.loadingByRoomThread };
    delete nextThreadLoading[threadId];
    const nextThreadDrafts = { ...state.draftsByRoomThread };
    delete nextThreadDrafts[threadId];

    const nextTeamStreaming = { ...state.streamingByRoomTeamTask };
    const nextTeamErrors = { ...state.errorByRoomTeamTask };
    for (const taskId of teamTaskIds) {
      delete nextTeamStreaming[taskId];
      delete nextTeamErrors[taskId];
    }

    const activePanel = state.roomRightPanelByRoom[roomId];
    const nextRoomRightPanelByRoom =
      activePanel?.kind === "thread" && activePanel.threadId === threadId
        ? { ...state.roomRightPanelByRoom, [roomId]: null }
        : state.roomRightPanelByRoom;

    if (!state.store) {
      return {
        streamingByRoomThread: nextThreadStreaming,
        errorByRoomThread: nextThreadErrors,
        loadingByRoomThread: nextThreadLoading,
        draftsByRoomThread: nextThreadDrafts,
        streamingByRoomTeamTask: nextTeamStreaming,
        errorByRoomTeamTask: nextTeamErrors,
        roomRightPanelByRoom: nextRoomRightPanelByRoom,
      };
    }

    const nextTeamTasksByThread = { ...(state.store.teamTasksByThread ?? {}) };
    delete nextTeamTasksByThread[threadId];
    const nextThreadMessagesByThread = { ...(state.store.threadMessagesByThread ?? {}) };
    delete nextThreadMessagesByThread[threadId];

    return {
      streamingByRoomThread: nextThreadStreaming,
      errorByRoomThread: nextThreadErrors,
      loadingByRoomThread: nextThreadLoading,
      draftsByRoomThread: nextThreadDrafts,
      streamingByRoomTeamTask: nextTeamStreaming,
      errorByRoomTeamTask: nextTeamErrors,
      roomRightPanelByRoom: nextRoomRightPanelByRoom,
      store: {
        ...state.store,
        threadsByRoom: {
          ...(state.store.threadsByRoom ?? {}),
          [roomId]: (state.store.threadsByRoom?.[roomId] ?? []).filter((t) => t.id !== threadId),
        },
        teamTasksByThread: nextTeamTasksByThread,
        threadMessagesByThread: nextThreadMessagesByThread,
      },
    };
  });
}

export function pruneAgentChatSessionFromStore(
  set: WorkbenchSet,
  targetKey: string,
  sessionId: string
): void {
  activeAgentChatAbortControllers.get(sessionId)?.abort();
  activeAgentChatAbortControllers.delete(sessionId);

  set((state) => {
    const nextStreaming = { ...state.streamingByAgentChat };
    delete nextStreaming[sessionId];

    if (!state.store) {
      return { streamingByAgentChat: nextStreaming };
    }

    const removed = (state.store.agentChatSessions ?? []).find((s) => s.id === sessionId);
    const remainingSessions = (state.store.agentChatSessions ?? []).filter(
      (s) => s.id !== sessionId
    );
    const scopeWorkspaceId = removed?.workspaceId ?? state.activeWorkspaceId;
    const nextForTarget = remainingSessions
      .filter(
        (s) =>
          s.targetKey === targetKey && (!scopeWorkspaceId || s.workspaceId === scopeWorkspaceId)
      )
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];

    const isActiveRemoved = state.activeAgentSessionByTarget[targetKey] === sessionId;
    const nextActiveByTarget = isActiveRemoved
      ? {
          ...state.activeAgentSessionByTarget,
          [targetKey]: nextForTarget?.id ?? "",
        }
      : state.activeAgentSessionByTarget;

    return {
      streamingByAgentChat: nextStreaming,
      activeAgentSessionByTarget: nextActiveByTarget,
      store: {
        ...state.store,
        agentChatSessions: remainingSessions,
        agentChatMessagesByTarget: {
          ...(state.store.agentChatMessagesByTarget ?? {}),
          [targetKey]: nextForTarget?.messages ?? [],
        },
      },
    };
  });
}
