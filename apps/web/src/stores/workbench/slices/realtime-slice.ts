import { isRoomActivelyViewed } from "@/lib/browser-notifications";
import { doesMessageMentionUser } from "@/lib/room-mentions";
import { notifyIncomingRoomMessage } from "@/lib/room-toast";
import type { ActiveRunSnapshot, WorkbenchRealtimeEvent } from "@/types/realtime";
import {
  pruneAgentChatSessionFromStore,
  pruneRoomThreadFromStore,
  pruneTaskSessionFromStore,
} from "../session-cleanup";
import {
  activeAgentChatAbortControllers,
  activeRoomAbortControllers,
  activeRoomTeamTaskAbortControllers,
  activeRoomThreadAbortControllers,
  activeSecretaryAbortControllers,
  activeTaskSessionAbortControllers,
  appendThinkingToTrace,
  closeActiveEventSource,
  getActiveEventSource,
  hasRealtimeConnectedOnce,
  sealOpenThinkingInTrace,
  setActiveEventSource,
  setRealtimeConnectedOnce,
  upsertToolCallTrace,
} from "../sse-client";
import type { WorkbenchGet, WorkbenchSet } from "../types";

export function createRealtimeSlice(set: WorkbenchSet, get: WorkbenchGet) {
  const removeRoomFromLocalState = (roomId: string): void => {
    activeRoomAbortControllers.get(roomId)?.abort();
    activeRoomAbortControllers.delete(roomId);
    const currentStore = get().store;
    const removedTaskIds = new Set(
      (currentStore?.tasks ?? []).filter((t) => t.roomId === roomId).map((t) => t.id)
    );
    const removedSessionIds = (currentStore?.taskSessions ?? [])
      .filter((s) => removedTaskIds.has(s.taskId))
      .map((s) => s.id);
    for (const sessionId of removedSessionIds) {
      activeTaskSessionAbortControllers.get(sessionId)?.abort();
      activeTaskSessionAbortControllers.delete(sessionId);
      get().closeTab(`task-session:${sessionId}`, { force: true });
    }
    for (const taskId of removedTaskIds) {
      get().closeTab(`task:${taskId}`, { force: true });
    }
    const threadTabsToClose = get().tabs.filter(
      (t) => t.kind === "room-thread" && t.roomId === roomId
    );
    for (const tab of threadTabsToClose) {
      get().closeTab(tab.id, { force: true });
    }
    get().closeTab(`room:${roomId}`, { force: true });
    set((state) => {
      if (!state.store) return state;
      const nextRooms = state.store.rooms.filter((r) => r.id !== roomId);
      const nextMsgs = { ...state.store.messagesByRoom };
      delete nextMsgs[roomId];
      const nextReadAt = { ...(state.store.roomReadAtByRoom ?? {}) };
      delete nextReadAt[roomId];
      const nextThreadsByRoom = { ...(state.store.threadsByRoom ?? {}) };
      delete nextThreadsByRoom[roomId];
      const nextRoomRightPanel = { ...state.roomRightPanelByRoom };
      delete nextRoomRightPanel[roomId];
      const nextStreaming = { ...state.streamingByRoom };
      delete nextStreaming[roomId];
      const nextErrors = { ...state.errorByRoom };
      delete nextErrors[roomId];
      const nextTasks = state.store.tasks.filter((t) => !removedTaskIds.has(t.id));
      const nextTaskSessions = (state.store.taskSessions ?? []).filter(
        (s) => !removedTaskIds.has(s.taskId)
      );
      const nextFiles = (state.store.files ?? []).filter(
        (f) => f.roomId !== roomId && (!f.taskId || !removedTaskIds.has(f.taskId))
      );
      const nextLastActiveRoomId =
        state.lastActiveRoomId === roomId
          ? (nextRooms.find((r) => r.workspaceId === state.activeWorkspaceId)?.id ?? "")
          : state.lastActiveRoomId;
      return {
        lastActiveRoomId: nextLastActiveRoomId,
        roomRightPanelByRoom: nextRoomRightPanel,
        streamingByRoom: nextStreaming,
        errorByRoom: nextErrors,
        store: {
          ...state.store,
          rooms: nextRooms,
          messagesByRoom: nextMsgs,
          threadsByRoom: nextThreadsByRoom,
          roomReadAtByRoom: nextReadAt,
          tasks: nextTasks,
          taskSessions: nextTaskSessions,
          files: nextFiles,
        },
      };
    });
  };

  const applyRealtimeEvent = (event: WorkbenchRealtimeEvent): void => {
    switch (event.type) {
      // --- Workspaces & Rooms ---
      case "workspace_created":
        set((state) => {
          if (!state.store) return state;
          const hasWs = state.store.workspaces.some((w) => w.id === event.workspace.id);
          const hasRoom = state.store.rooms.some((r) => r.id === event.defaultRoom.id);
          const existingMsgs = state.store.messagesByRoom[event.defaultRoom.id] ?? [];
          const nextMsgs =
            event.welcomeMessage && !existingMsgs.some((m) => m.id === event.welcomeMessage?.id)
              ? [...existingMsgs, event.welcomeMessage]
              : existingMsgs;

          return {
            store: {
              ...state.store,
              workspaces: hasWs
                ? state.store.workspaces
                : [...state.store.workspaces, event.workspace],
              rooms: hasRoom ? state.store.rooms : [...state.store.rooms, event.defaultRoom],
              messagesByRoom: {
                ...state.store.messagesByRoom,
                [event.defaultRoom.id]: nextMsgs,
              },
            },
          };
        });
        break;

      case "workspace_updated":
        set((state) => {
          if (!state.store) return state;
          const nextConnectors = Array.isArray(event.workspace.enabledConnectorIds)
            ? {
                ...state.enabledConnectorsByWorkspace,
                [event.workspace.id]: event.workspace.enabledConnectorIds,
              }
            : state.enabledConnectorsByWorkspace;
          return {
            enabledConnectorsByWorkspace: nextConnectors,
            store: {
              ...state.store,
              workspaces: state.store.workspaces.map((w) =>
                w.id === event.workspace.id ? event.workspace : w
              ),
            },
          };
        });
        break;

      case "workspace_deleted":
        void get().fetchState(get().activeWorkspaceId === event.workspaceId);
        break;

      case "workspace_member_removed": {
        const currentUser = get().currentUser;
        if (currentUser && event.userId === currentUser.id) {
          void get().fetchState(get().activeWorkspaceId === event.workspaceId);
        } else {
          void get().fetchState(false);
        }
        break;
      }

      case "connectors_changed":
        set((state) => ({
          enabledConnectorsByWorkspace: {
            ...state.enabledConnectorsByWorkspace,
            [event.workspaceId]: event.enabledConnectorIds,
          },
          ...(state.store
            ? {
                store: {
                  ...state.store,
                  workspaces: state.store.workspaces.map((w) =>
                    w.id === event.workspaceId
                      ? { ...w, enabledConnectorIds: event.enabledConnectorIds }
                      : w
                  ),
                },
              }
            : {}),
        }));
        break;

      case "room_created": {
        const currentUser = get().currentUser;
        if (
          currentUser &&
          !event.room.members.some((m) => m.kind === "human" && m.id === currentUser.id)
        ) {
          break;
        }
        set((state) => {
          if (!state.store) return state;
          if (state.store.rooms.some((r) => r.id === event.room.id)) return state;
          return {
            store: {
              ...state.store,
              rooms: [...state.store.rooms, event.room],
              messagesByRoom: {
                ...state.store.messagesByRoom,
                [event.room.id]: state.store.messagesByRoom[event.room.id] ?? [],
              },
            },
          };
        });
        break;
      }

      case "room_updated": {
        const currentUser = get().currentUser;
        const isMember =
          !currentUser ||
          event.room.members.some((m) => m.kind === "human" && m.id === currentUser.id);
        if (!isMember) {
          removeRoomFromLocalState(event.room.id);
          break;
        }
        const hadRoom = Boolean(get().store?.rooms.some((r) => r.id === event.room.id));
        set((state) => {
          if (!state.store) return state;
          const exists = state.store.rooms.some((r) => r.id === event.room.id);
          return {
            store: {
              ...state.store,
              rooms: exists
                ? state.store.rooms.map((r) =>
                    r.id === event.room.id
                      ? { ...event.room, myLocalWorkingDirectory: r.myLocalWorkingDirectory }
                      : r
                  )
                : [...state.store.rooms, event.room],
              messagesByRoom: exists
                ? state.store.messagesByRoom
                : {
                    ...state.store.messagesByRoom,
                    [event.room.id]: state.store.messagesByRoom[event.room.id] ?? [],
                  },
            },
          };
        });
        if (!hadRoom) {
          void get().fetchState(false);
        }
        break;
      }

      case "room_deleted":
        removeRoomFromLocalState(event.roomId);
        break;

      case "room_user_preference_updated": {
        const currentUser = get().currentUser;
        if (currentUser && event.userId !== currentUser.id) {
          break;
        }
        set((state) => {
          if (!state.store) return state;
          const nextDir = event.localWorkingDirectory ?? undefined;
          return {
            store: {
              ...state.store,
              rooms: state.store.rooms.map((r) =>
                r.id === event.roomId ? { ...r, myLocalWorkingDirectory: nextDir } : r
              ),
            },
          };
        });
        break;
      }

      case "room_reset": {
        const resetThreadTabs = get().tabs.filter(
          (t) => t.kind === "room-thread" && t.roomId === event.roomId
        );
        for (const tab of resetThreadTabs) {
          get().closeTab(tab.id, { force: true });
        }
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const nextRoomRightPanel = { ...state.roomRightPanelByRoom };
          if (nextRoomRightPanel[event.roomId]?.kind === "thread") {
            delete nextRoomRightPanel[event.roomId];
          }
          return {
            roomRightPanelByRoom: nextRoomRightPanel,
            store: {
              ...state.store,
              messagesByRoom: { ...state.store.messagesByRoom, [event.roomId]: [] },
              threadsByRoom: { ...(state.store.threadsByRoom ?? {}), [event.roomId]: [] },
            },
            errorByRoom: { ...state.errorByRoom, [event.roomId]: null },
          };
        });
        break;
      }

      case "room_message_added": {
        const beforeState = get();
        const targetRoom = beforeState.store?.rooms.find((r) => r.id === event.roomId);
        if (!targetRoom) {
          if (beforeState.store) {
            void get().fetchState(false);
          }
          break;
        }

        const existingBefore = beforeState.store?.messagesByRoom[event.roomId] ?? [];
        const isBrandNewMessage = !existingBefore.some((m) => m.id === event.message.id);
        const isViewingRoomActive = isRoomActivelyViewed(beforeState.activeTabId, event.roomId);

        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const existing = state.store.messagesByRoom[event.roomId] ?? [];
          if (existing.some((m) => m.id === event.message.id)) return state;
          const isViewingRoom = isRoomActivelyViewed(state.activeTabId, event.roomId);
          return {
            store: {
              ...state.store,
              messagesByRoom: {
                ...state.store.messagesByRoom,
                [event.roomId]: [...existing, event.message],
              },
              ...(isViewingRoom
                ? {
                    roomReadAtByRoom: {
                      ...(state.store.roomReadAtByRoom ?? {}),
                      [event.roomId]: event.message.createdAt,
                    },
                  }
                : {}),
            },
          };
        });

        if (isViewingRoomActive) {
          void get().markRoomRead(event.roomId);
        } else if (isBrandNewMessage) {
          const currentUser = beforeState.currentUser;
          const isFromSelf = Boolean(currentUser && event.message.senderId === currentUser.id);
          if (!isFromSelf) {
            const isMentioned = doesMessageMentionUser(event.message, currentUser);
            const workspaceName =
              targetRoom.workspaceId !== beforeState.activeWorkspaceId
                ? beforeState.store?.workspaces.find((w) => w.id === targetRoom.workspaceId)?.name
                : undefined;
            notifyIncomingRoomMessage({
              roomId: targetRoom.id,
              roomName: targetRoom.name,
              workspaceName,
              message: event.message,
              isMentioned,
              onOpenRoom: (roomId) => get().openRoomTab(roomId),
            });
          }
        }
        if (
          beforeState.store &&
          !beforeState.store.workspaces.some((w) => w.id === targetRoom.workspaceId)
        ) {
          void get().fetchState(false);
        }
        break;
      }

      case "room_message_deleted":
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          return {
            store: {
              ...state.store,
              messagesByRoom: {
                ...state.store.messagesByRoom,
                [event.roomId]: (state.store.messagesByRoom[event.roomId] ?? []).filter(
                  (m) => m.id !== event.messageId
                ),
              },
            },
          };
        });
        break;

      case "room_stream_start":
        if (activeRoomAbortControllers.has(event.roomId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          return {
            errorByRoom: { ...state.errorByRoom, [event.roomId]: null },
            streamingByRoom: {
              ...state.streamingByRoom,
              [event.roomId]: {
                agentName: event.agentName,
                agentHandle: event.agentHandle,
                modelLabel: event.modelLabel,
                content: state.streamingByRoom[event.roomId]?.content ?? "",
                thinking: state.streamingByRoom[event.roomId]?.thinking ?? "",
                toolCalls: state.streamingByRoom[event.roomId]?.toolCalls ?? [],
              },
            },
          };
        });
        break;

      case "room_stream_delta":
        if (activeRoomAbortControllers.has(event.roomId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoom[event.roomId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoom: {
              ...state.streamingByRoom,
              [event.roomId]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;

      case "room_stream_thinking":
        if (activeRoomAbortControllers.has(event.roomId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoom[event.roomId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoom: {
              ...state.streamingByRoom,
              [event.roomId]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;

      case "room_stream_tool":
        if (activeRoomAbortControllers.has(event.roomId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoom[event.roomId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            toolCalls: [],
          };
          return {
            streamingByRoom: {
              ...state.streamingByRoom,
              [event.roomId]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;

      case "room_stream_end":
        if (activeRoomAbortControllers.has(event.roomId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const nextStreaming = { ...state.streamingByRoom };
          delete nextStreaming[event.roomId];
          return {
            streamingByRoom: nextStreaming,
            errorByRoom: event.error
              ? { ...state.errorByRoom, [event.roomId]: event.error }
              : state.errorByRoom,
          };
        });
        break;

      // --- Room Secondary Threads ---
      case "room_thread_created":
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const existing = state.store.threadsByRoom?.[event.roomId] ?? [];
          if (existing.some((t) => t.id === event.thread.id)) {
            return {
              store: {
                ...state.store,
                threadsByRoom: {
                  ...(state.store.threadsByRoom ?? {}),
                  [event.roomId]: existing.map((t) =>
                    t.id === event.thread.id ? event.thread : t
                  ),
                },
              },
            };
          }
          return {
            store: {
              ...state.store,
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [event.roomId]: [event.thread, ...existing],
              },
            },
          };
        });
        break;

      case "room_thread_updated":
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const existing = state.store.threadsByRoom?.[event.roomId] ?? [];
          const has = existing.some((t) => t.id === event.thread.id);
          return {
            store: {
              ...state.store,
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [event.roomId]: has
                  ? existing.map((t) => (t.id === event.thread.id ? event.thread : t))
                  : [event.thread, ...existing],
              },
            },
          };
        });
        break;

      case "room_thread_deleted":
        pruneRoomThreadFromStore(set, get, event.roomId, event.threadId);
        break;

      case "room_thread_message_added":
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const existing = state.store.threadMessagesByThread?.[event.threadId] ?? [];
          if (existing.some((m) => m.id === event.message.id)) return state;
          return {
            store: {
              ...state.store,
              threadMessagesByThread: {
                ...(state.store.threadMessagesByThread ?? {}),
                [event.threadId]: [...existing, event.message],
              },
            },
          };
        });
        break;

      case "room_thread_stream_start":
        if (activeRoomThreadAbortControllers.has(event.threadId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          return {
            errorByRoomThread: { ...state.errorByRoomThread, [event.threadId]: null },
            streamingByRoomThread: {
              ...state.streamingByRoomThread,
              [event.threadId]: {
                agentName: event.agentName,
                agentHandle: event.agentHandle,
                modelLabel: event.modelLabel,
                content: state.streamingByRoomThread[event.threadId]?.content ?? "",
                thinking: state.streamingByRoomThread[event.threadId]?.thinking ?? "",
                toolCalls: state.streamingByRoomThread[event.threadId]?.toolCalls ?? [],
              },
            },
          };
        });
        break;

      case "room_thread_stream_delta":
        if (activeRoomThreadAbortControllers.has(event.threadId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomThread[event.threadId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomThread: {
              ...state.streamingByRoomThread,
              [event.threadId]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;

      case "room_thread_stream_thinking":
        if (activeRoomThreadAbortControllers.has(event.threadId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomThread[event.threadId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomThread: {
              ...state.streamingByRoomThread,
              [event.threadId]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;

      case "room_thread_stream_tool":
        if (activeRoomThreadAbortControllers.has(event.threadId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomThread[event.threadId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomThread: {
              ...state.streamingByRoomThread,
              [event.threadId]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;

      case "room_thread_stream_end":
        if (activeRoomThreadAbortControllers.has(event.threadId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const nextStreaming = { ...state.streamingByRoomThread };
          delete nextStreaming[event.threadId];
          return {
            streamingByRoomThread: nextStreaming,
            errorByRoomThread: event.error
              ? { ...state.errorByRoomThread, [event.threadId]: event.error }
              : state.errorByRoomThread,
          };
        });
        break;

      // --- Room Agent Team Subtasks ---
      case "room_team_task_created":
      case "room_team_task_updated":
        set((state) => {
          if (!state.store || !state.store.rooms.some((r) => r.id === event.roomId)) return state;
          const existing = state.store.teamTasksByThread?.[event.threadId] ?? [];
          const has = existing.some((t) => t.id === event.task.id);
          const nextList = has
            ? existing.map((t) => (t.id === event.task.id ? event.task : t))
            : [...existing, event.task].sort((a, b) => a.seq - b.seq);
          return {
            store: {
              ...state.store,
              teamTasksByThread: {
                ...(state.store.teamTasksByThread ?? {}),
                [event.threadId]: nextList,
              },
            },
          };
        });
        break;

      case "room_team_task_stream_start":
        if (activeRoomTeamTaskAbortControllers.has(event.taskId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          return {
            errorByRoomTeamTask: { ...state.errorByRoomTeamTask, [event.taskId]: null },
            streamingByRoomTeamTask: {
              ...state.streamingByRoomTeamTask,
              [event.taskId]: {
                agentName: event.agentName,
                agentHandle: event.agentHandle,
                modelLabel: event.modelLabel,
                content: state.streamingByRoomTeamTask[event.taskId]?.content ?? "",
                thinking: state.streamingByRoomTeamTask[event.taskId]?.thinking ?? "",
                toolCalls: state.streamingByRoomTeamTask[event.taskId]?.toolCalls ?? [],
              },
            },
          };
        });
        break;

      case "room_team_task_stream_delta":
        if (activeRoomTeamTaskAbortControllers.has(event.taskId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomTeamTask[event.taskId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomTeamTask: {
              ...state.streamingByRoomTeamTask,
              [event.taskId]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;

      case "room_team_task_stream_thinking":
        if (activeRoomTeamTaskAbortControllers.has(event.taskId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomTeamTask[event.taskId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomTeamTask: {
              ...state.streamingByRoomTeamTask,
              [event.taskId]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;

      case "room_team_task_stream_tool":
        if (activeRoomTeamTaskAbortControllers.has(event.taskId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const current = state.streamingByRoomTeamTask[event.taskId] ?? {
            agentName: "Agent",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByRoomTeamTask: {
              ...state.streamingByRoomTeamTask,
              [event.taskId]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;

      case "room_team_task_stream_end":
        if (activeRoomTeamTaskAbortControllers.has(event.taskId)) break;
        set((state) => {
          if (!state.store?.rooms.some((r) => r.id === event.roomId)) return state;
          const nextStreaming = { ...state.streamingByRoomTeamTask };
          delete nextStreaming[event.taskId];
          return {
            streamingByRoomTeamTask: nextStreaming,
            errorByRoomTeamTask: event.error
              ? { ...state.errorByRoomTeamTask, [event.taskId]: event.error }
              : state.errorByRoomTeamTask,
          };
        });
        break;

      // --- Tasks & Task Sessions ---
      case "task_created":
        set((state) => {
          if (!state.store) return state;
          if (state.store.tasks.some((t) => t.id === event.task.id)) return state;
          return {
            store: { ...state.store, tasks: [event.task, ...state.store.tasks] },
          };
        });
        break;

      case "task_updated":
      case "task_asset_added":
      case "task_asset_deleted":
        set((state) => {
          if (!state.store) return state;
          const exists = state.store.tasks.some((t) => t.id === event.task.id);
          return {
            store: {
              ...state.store,
              tasks: exists
                ? state.store.tasks.map((t) => (t.id === event.task.id ? event.task : t))
                : [event.task, ...state.store.tasks],
            },
          };
        });
        break;

      case "task_deleted": {
        const sessionsToClose = (get().store?.taskSessions ?? []).filter(
          (s) => s.taskId === event.taskId
        );
        for (const s of sessionsToClose) {
          activeTaskSessionAbortControllers.get(s.id)?.abort();
          activeTaskSessionAbortControllers.delete(s.id);
          get().closeTab(`task-session:${s.id}`, { force: true });
        }
        get().closeTab(`task:${event.taskId}`, { force: true });
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              tasks: state.store.tasks.filter((t) => t.id !== event.taskId),
              taskSessions: (state.store.taskSessions ?? []).filter(
                (s) => s.taskId !== event.taskId
              ),
            },
          };
        });
        break;
      }

      case "tasks_reordered":
        set((state) => {
          if (!state.store) return state;
          const orderMap = new Map<string, number>();
          event.orderedTaskIds.forEach((id, idx) => orderMap.set(id, idx));
          const wsTasks = state.store.tasks
            .filter((t) => t.workspaceId === event.workspaceId)
            .sort(
              (a, b) =>
                (orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
                (orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER)
            );
          const otherTasks = state.store.tasks.filter((t) => t.workspaceId !== event.workspaceId);
          return {
            store: { ...state.store, tasks: [...wsTasks, ...otherTasks] },
          };
        });
        break;

      case "task_session_created":
        set((state) => {
          if (!state.store) return state;
          const prevSessions = state.store.taskSessions ?? [];
          const isOwn =
            !state.currentUser ||
            !event.session.createdByUserId ||
            event.session.createdByUserId === state.currentUser.id;
          const hasSession = prevSessions.some((s) => s.id === event.session.id);
          return {
            store: {
              ...state.store,
              tasks: state.store.tasks.map((t) => (t.id === event.task.id ? event.task : t)),
              taskSessions: !isOwn || hasSession ? prevSessions : [event.session, ...prevSessions],
            },
          };
        });
        break;

      case "task_session_deleted":
        pruneTaskSessionFromStore(set, get, event.sessionId);
        break;

      case "task_session_message_added":
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              taskSessions: (state.store.taskSessions ?? []).map((session) => {
                if (session.id !== event.sessionId) return session;
                if (session.messages.some((m) => m.id === event.message.id)) return session;
                return {
                  ...session,
                  modelLabel: event.message.modelLabel ?? session.modelLabel,
                  updatedAt: event.message.createdAt,
                  messages: [...session.messages, event.message],
                };
              }),
            },
          };
        });
        break;

      case "task_session_stream_start":
        if (activeTaskSessionAbortControllers.has(event.sessionId)) break;
        set((state) => ({
          errorByTaskSession: { ...state.errorByTaskSession, [event.sessionId]: null },
          streamingByTaskSession: {
            ...state.streamingByTaskSession,
            [event.sessionId]: {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              content: state.streamingByTaskSession[event.sessionId]?.content ?? "",
              thinking: state.streamingByTaskSession[event.sessionId]?.thinking ?? "",
              toolCalls: state.streamingByTaskSession[event.sessionId]?.toolCalls ?? [],
            },
          },
        }));
        break;

      case "task_session_stream_delta":
        if (activeTaskSessionAbortControllers.has(event.sessionId)) break;
        set((state) => {
          const current = state.streamingByTaskSession[event.sessionId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByTaskSession: {
              ...state.streamingByTaskSession,
              [event.sessionId]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;

      case "task_session_stream_thinking":
        if (activeTaskSessionAbortControllers.has(event.sessionId)) break;
        set((state) => {
          const current = state.streamingByTaskSession[event.sessionId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByTaskSession: {
              ...state.streamingByTaskSession,
              [event.sessionId]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;

      case "task_session_stream_tool":
        if (activeTaskSessionAbortControllers.has(event.sessionId)) break;
        set((state) => {
          const current = state.streamingByTaskSession[event.sessionId] ?? {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            toolCalls: [],
          };
          return {
            streamingByTaskSession: {
              ...state.streamingByTaskSession,
              [event.sessionId]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;

      case "task_session_stream_end":
        if (activeTaskSessionAbortControllers.has(event.sessionId)) break;
        set((state) => {
          const nextStreaming = { ...state.streamingByTaskSession };
          delete nextStreaming[event.sessionId];
          return {
            streamingByTaskSession: nextStreaming,
            errorByTaskSession: event.error
              ? { ...state.errorByTaskSession, [event.sessionId]: event.error }
              : state.errorByTaskSession,
          };
        });
        break;

      // --- Infrastructure, Members & Files ---
      case "runtimes_changed":
        void get().refreshRuntimes();
        break;

      case "providers_changed":
        void get().refreshProviders(event.workspaceId);
        break;

      case "decision_config_changed":
        void get().refreshDecisionConfig(event.workspaceId);
        break;

      case "workspace_members_changed":
        void get().fetchState(false);
        break;

      case "file_added":
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.files ?? [];
          if (existing.some((f) => f.id === event.file.id)) return state;
          return {
            store: { ...state.store, files: [event.file, ...existing] },
          };
        });
        break;

      case "file_deleted":
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              files: (state.store.files ?? []).filter((f) => f.id !== event.fileId),
            },
          };
        });
        break;

      // --- Private Secretary ---
      case "secretary_reset":
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              secretaryMessagesByWorkspace: {
                ...(state.store.secretaryMessagesByWorkspace ?? {}),
                [event.workspaceId]: [],
              },
            },
            errorBySecretary: { ...state.errorBySecretary, [event.workspaceId]: null },
          };
        });
        break;

      case "secretary_message_added":
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.secretaryMessagesByWorkspace?.[event.workspaceId] ?? [];
          if (existing.some((m) => m.id === event.message.id)) return state;
          return {
            store: {
              ...state.store,
              secretaryMessagesByWorkspace: {
                ...(state.store.secretaryMessagesByWorkspace ?? {}),
                [event.workspaceId]: [...existing, event.message],
              },
            },
          };
        });
        break;

      case "secretary_stream_start":
        if (activeSecretaryAbortControllers.has(event.workspaceId)) break;
        set((state) => ({
          errorBySecretary: { ...state.errorBySecretary, [event.workspaceId]: null },
          streamingBySecretary: {
            ...state.streamingBySecretary,
            [event.workspaceId]: {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              content: state.streamingBySecretary[event.workspaceId]?.content ?? "",
              thinking: state.streamingBySecretary[event.workspaceId]?.thinking ?? "",
              toolCalls: state.streamingBySecretary[event.workspaceId]?.toolCalls ?? [],
            },
          },
        }));
        break;

      case "secretary_stream_delta":
        if (activeSecretaryAbortControllers.has(event.workspaceId)) break;
        set((state) => {
          const current = state.streamingBySecretary[event.workspaceId] ?? {
            agentName: "kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingBySecretary: {
              ...state.streamingBySecretary,
              [event.workspaceId]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;

      case "secretary_stream_thinking":
        if (activeSecretaryAbortControllers.has(event.workspaceId)) break;
        set((state) => {
          const current = state.streamingBySecretary[event.workspaceId] ?? {
            agentName: "kova",
            agentHandle: "kova",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingBySecretary: {
              ...state.streamingBySecretary,
              [event.workspaceId]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;

      case "secretary_stream_tool":
        if (activeSecretaryAbortControllers.has(event.workspaceId)) break;
        set((state) => {
          const current = state.streamingBySecretary[event.workspaceId] ?? {
            agentName: "kova",
            agentHandle: "kova",
            content: "",
            toolCalls: [],
          };
          return {
            streamingBySecretary: {
              ...state.streamingBySecretary,
              [event.workspaceId]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;

      case "secretary_stream_end":
        if (activeSecretaryAbortControllers.has(event.workspaceId)) break;
        set((state) => {
          const nextStreaming = { ...state.streamingBySecretary };
          delete nextStreaming[event.workspaceId];
          return {
            streamingBySecretary: nextStreaming,
            errorBySecretary: event.error
              ? { ...state.errorBySecretary, [event.workspaceId]: event.error }
              : state.errorBySecretary,
          };
        });
        break;

      // --- Custom Agents & Direct Agent Chats ---
      case "agent_created":
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.agents ?? [];
          if (existing.some((a) => a.id === event.agent.id)) return state;
          return {
            store: { ...state.store, agents: [...existing, event.agent] },
          };
        });
        break;

      case "agent_updated": {
        const currentUser = get().currentUser;
        const role = get().store?.rolesByWorkspace?.[event.agent.workspaceId];
        const isAdmin = role === "owner" || role === "admin";
        const isCreator = Boolean(
          currentUser?.id && event.agent.createdByUserId === currentUser.id
        );
        const visibleToMe =
          event.agent.shareStatus === "approved" ||
          isCreator ||
          (isAdmin && event.agent.shareStatus === "pending");

        if (!visibleToMe) {
          get().closeTab(`agent:custom:${event.agent.id}`);
        }

        set((state) => {
          if (!state.store) return state;
          const existing = state.store.agents ?? [];
          if (!visibleToMe) {
            return {
              store: {
                ...state.store,
                agents: existing.filter((a) => a.id !== event.agent.id),
              },
            };
          }
          const hasAgent = existing.some((a) => a.id === event.agent.id);
          return {
            store: {
              ...state.store,
              agents: hasAgent
                ? existing.map((a) => (a.id === event.agent.id ? event.agent : a))
                : [...existing, event.agent],
            },
          };
        });
        break;
      }

      case "agent_deleted":
        get().closeTab(`agent:custom:${event.agentId}`);
        set((state) => {
          if (!state.store) return state;
          const nextMessages = { ...(state.store.agentChatMessagesByTarget ?? {}) };
          delete nextMessages[`custom:${event.agentId}`];
          return {
            store: {
              ...state.store,
              agents: (state.store.agents ?? []).filter((a) => a.id !== event.agentId),
              agentChatSessions: (state.store.agentChatSessions ?? []).filter(
                (s) => s.targetKey !== `custom:${event.agentId}`
              ),
              agentChatMessagesByTarget: nextMessages,
            },
          };
        });
        break;

      case "agent_chat_session_created":
      case "agent_chat_session_updated":
        set((state) => {
          if (!state.store) return state;
          const existingList = state.store.agentChatSessions ?? [];
          const prev = existingList.find((s) => s.id === event.session.id);
          const mergedMessages =
            event.session.messages.length > 0 ? event.session.messages : (prev?.messages ?? []);
          const nextSessions = [
            { ...event.session, messages: mergedMessages },
            ...existingList.filter((s) => s.id !== event.session.id),
          ].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
          return {
            store: {
              ...state.store,
              agentChatSessions: nextSessions,
            },
          };
        });
        break;

      case "agent_chat_session_deleted":
        pruneAgentChatSessionFromStore(set, event.targetKey, event.sessionId);
        break;

      case "agent_chat_reset":
        set((state) => {
          if (!state.store) return state;
          const nextSessions = (state.store.agentChatSessions ?? []).map((sess) => {
            if (event.sessionId) {
              return sess.id === event.sessionId
                ? { ...sess, title: "新对话", messages: [] }
                : sess;
            }
            return sess.targetKey === event.targetKey
              ? { ...sess, title: "新对话", messages: [] }
              : sess;
          });
          return {
            store: {
              ...state.store,
              agentChatSessions: nextSessions,
              agentChatMessagesByTarget: {
                ...(state.store.agentChatMessagesByTarget ?? {}),
                [event.targetKey]: [],
              },
            },
            errorByAgentChat: { ...state.errorByAgentChat, [event.targetKey]: null },
          };
        });
        break;

      case "agent_chat_message_added":
        set((state) => {
          if (!state.store) return state;
          const targetSessionId = event.sessionId ?? event.message.sessionId;
          const existingSessions = state.store.agentChatSessions ?? [];
          const hasTargetSession =
            Boolean(targetSessionId) && existingSessions.some((s) => s.id === targetSessionId);
          const nextSessions = hasTargetSession
            ? existingSessions
                .map((sess) => {
                  if (sess.id !== targetSessionId) return sess;
                  if (sess.messages.some((m) => m.id === event.message.id)) return sess;
                  return {
                    ...sess,
                    messages: [...sess.messages, event.message],
                    updatedAt: event.message.createdAt,
                  };
                })
                .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            : existingSessions;
          const existing = state.store.agentChatMessagesByTarget?.[event.targetKey] ?? [];
          if (existing.some((m) => m.id === event.message.id)) {
            return {
              store: {
                ...state.store,
                agentChatSessions: nextSessions,
              },
            };
          }
          return {
            store: {
              ...state.store,
              agentChatSessions: nextSessions,
              agentChatMessagesByTarget: {
                ...(state.store.agentChatMessagesByTarget ?? {}),
                [event.targetKey]: [...existing, event.message],
              },
            },
          };
        });
        break;

      case "agent_chat_stream_start": {
        const streamKey = event.sessionId ?? `pending:${event.targetKey}`;
        if (activeAgentChatAbortControllers.has(streamKey)) break;
        set((state) => ({
          errorByAgentChat: { ...state.errorByAgentChat, [event.targetKey]: null },
          streamingByAgentChat: {
            ...state.streamingByAgentChat,
            [streamKey]: {
              agentName: event.agentName,
              agentHandle: event.agentHandle,
              modelLabel: event.modelLabel,
              content: state.streamingByAgentChat[streamKey]?.content ?? "",
              thinking: state.streamingByAgentChat[streamKey]?.thinking ?? "",
              toolCalls: state.streamingByAgentChat[streamKey]?.toolCalls ?? [],
            },
          },
        }));
        break;
      }

      case "agent_chat_stream_delta": {
        const streamKey = event.sessionId ?? `pending:${event.targetKey}`;
        if (activeAgentChatAbortControllers.has(streamKey)) break;
        set((state) => {
          const current = state.streamingByAgentChat[streamKey] ?? {
            agentName: "智能体",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByAgentChat: {
              ...state.streamingByAgentChat,
              [streamKey]: {
                ...current,
                content: current.content + event.text,
                toolCalls: event.text.trim()
                  ? sealOpenThinkingInTrace(current.toolCalls)
                  : current.toolCalls,
              },
            },
          };
        });
        break;
      }

      case "agent_chat_stream_thinking": {
        const streamKey = event.sessionId ?? `pending:${event.targetKey}`;
        if (activeAgentChatAbortControllers.has(streamKey)) break;
        set((state) => {
          const current = state.streamingByAgentChat[streamKey] ?? {
            agentName: "智能体",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          };
          return {
            streamingByAgentChat: {
              ...state.streamingByAgentChat,
              [streamKey]: {
                ...current,
                thinking: (current.thinking ?? "") + event.text,
                toolCalls: appendThinkingToTrace(current.toolCalls, event.text),
              },
            },
          };
        });
        break;
      }

      case "agent_chat_stream_tool": {
        const streamKey = event.sessionId ?? `pending:${event.targetKey}`;
        if (activeAgentChatAbortControllers.has(streamKey)) break;
        set((state) => {
          const current = state.streamingByAgentChat[streamKey] ?? {
            agentName: "智能体",
            agentHandle: "agent",
            content: "",
            toolCalls: [],
          };
          return {
            streamingByAgentChat: {
              ...state.streamingByAgentChat,
              [streamKey]: {
                ...current,
                toolCalls: upsertToolCallTrace(current.toolCalls, event.trace),
              },
            },
          };
        });
        break;
      }

      case "agent_chat_stream_end": {
        const streamKey = event.sessionId ?? `pending:${event.targetKey}`;
        if (activeAgentChatAbortControllers.has(streamKey)) break;
        set((state) => {
          const nextStreaming = { ...state.streamingByAgentChat };
          delete nextStreaming[streamKey];
          delete nextStreaming[`pending:${event.targetKey}`];
          return {
            streamingByAgentChat: nextStreaming,
            errorByAgentChat: event.error
              ? { ...state.errorByAgentChat, [event.targetKey]: event.error }
              : state.errorByAgentChat,
          };
        });
        break;
      }
    }
  };

  return {
    realtimeConnected: false,

    connectRealtime: () => {
      if (typeof window === "undefined") {
        return () => {};
      }
      closeActiveEventSource();

      let disposed = false;
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
      let reconnectAttempt = 0;

      const clearReconnectTimer = () => {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      };

      const scheduleReconnect = () => {
        if (disposed || reconnectTimer) return;
        const delayMs = Math.min(15_000, 1500 * 2 ** reconnectAttempt);
        reconnectAttempt = Math.min(reconnectAttempt + 1, 4);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (disposed) return;
          void fetch("/api/auth/refresh", { method: "POST" })
            .then((res) => {
              if (disposed) return;
              if (res.status === 401) {
                void get().fetchState(false);
                return;
              }
              openStream();
            })
            .catch(() => {
              if (!disposed) openStream();
            });
        }, delayMs);
      };

      const openStream = () => {
        if (disposed) return;
        closeActiveEventSource();

        const source = new EventSource("/api/events");
        setActiveEventSource(source);

        source.addEventListener("connected", (rawEvent) => {
          reconnectAttempt = 0;
          clearReconnectTimer();
          set({ realtimeConnected: true });
          try {
            const payload = JSON.parse((rawEvent as MessageEvent<string>).data) as {
              activeRuns?: ActiveRunSnapshot[];
            };
            if (Array.isArray(payload.activeRuns) && payload.activeRuns.length > 0) {
              set((state) => {
                const nextRoomStreaming = { ...state.streamingByRoom };
                const nextRoomThreadStreaming = { ...state.streamingByRoomThread };
                const nextTeamTaskStreaming = { ...state.streamingByRoomTeamTask };
                const nextTaskStreaming = { ...state.streamingByTaskSession };
                const nextSecretaryStreaming = { ...state.streamingBySecretary };
                const nextAgentChatStreaming = { ...state.streamingByAgentChat };
                for (const run of payload.activeRuns ?? []) {
                  const draft = {
                    agentName: run.agentName,
                    agentHandle: run.agentHandle,
                    modelLabel: run.modelLabel,
                    content: "",
                    toolCalls: [],
                  };
                  if (
                    run.scopeType === "room" &&
                    state.store?.rooms.some((r) => r.id === run.targetId) &&
                    !nextRoomStreaming[run.targetId]
                  ) {
                    nextRoomStreaming[run.targetId] = draft;
                  } else if (
                    run.scopeType === "room_thread" &&
                    !nextRoomThreadStreaming[run.targetId]
                  ) {
                    nextRoomThreadStreaming[run.targetId] = draft;
                  } else if (
                    run.scopeType === "room_team_task" &&
                    !nextTeamTaskStreaming[run.targetId]
                  ) {
                    nextTeamTaskStreaming[run.targetId] = draft;
                  } else if (run.scopeType === "task_session" && !nextTaskStreaming[run.targetId]) {
                    nextTaskStreaming[run.targetId] = draft;
                  } else if (
                    run.scopeType === "secretary" &&
                    !nextSecretaryStreaming[run.targetId]
                  ) {
                    nextSecretaryStreaming[run.targetId] = draft;
                  } else if (
                    run.scopeType === "agent_chat" &&
                    !nextAgentChatStreaming[run.targetId]
                  ) {
                    nextAgentChatStreaming[run.targetId] = draft;
                  }
                }
                return {
                  streamingByRoom: nextRoomStreaming,
                  streamingByRoomThread: nextRoomThreadStreaming,
                  streamingByRoomTeamTask: nextTeamTaskStreaming,
                  streamingByTaskSession: nextTaskStreaming,
                  streamingBySecretary: nextSecretaryStreaming,
                  streamingByAgentChat: nextAgentChatStreaming,
                };
              });
            }
          } catch {
            // Ignore malformed connected metadata
          }

          if (hasRealtimeConnectedOnce()) {
            void get().fetchState(false);
          }
          setRealtimeConnectedOnce(true);
        });

        source.addEventListener("realtime", (rawEvent) => {
          try {
            const parsed = JSON.parse(
              (rawEvent as MessageEvent<string>).data
            ) as WorkbenchRealtimeEvent;
            applyRealtimeEvent(parsed);
          } catch {
            // Ignore malformed realtime packet
          }
        });

        source.onerror = () => {
          set({ realtimeConnected: false });
          if (source.readyState === EventSource.CLOSED) {
            if (getActiveEventSource() === source) {
              setActiveEventSource(null);
            }
            scheduleReconnect();
          }
        };
      };

      const ensureConnectedOnResume = () => {
        if (disposed || document.visibilityState === "hidden") return;
        const current = getActiveEventSource();
        if (!current || current.readyState === EventSource.CLOSED) {
          clearReconnectTimer();
          reconnectAttempt = 0;
          openStream();
        }
      };

      openStream();
      window.addEventListener("focus", ensureConnectedOnResume);
      document.addEventListener("visibilitychange", ensureConnectedOnResume);

      return () => {
        disposed = true;
        clearReconnectTimer();
        window.removeEventListener("focus", ensureConnectedOnResume);
        document.removeEventListener("visibilitychange", ensureConnectedOnResume);
        closeActiveEventSource();
        set({ realtimeConnected: false });
      };
    },
  };
}
