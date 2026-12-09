import type { ComposerValue } from "@/components/ui/composer";
import {
  getDefaultConnectorIdsForSurface,
  getDefaultWorkspaceConnectorIds,
  type ContextUsageSnapshot,
  type ExecutionSurface,
  type SessionExecutionPreferences,
} from "@kova/protocol";
import type {
  ChatMessageItem,
  Room,
  RoomAiReplyMode,
  RoomTeamTaskItem,
  RoomThreadItem,
  RoomThreadMessageItem,
  SecretaryMessageItem,
  SecretaryModelOverride,
  TaskAsset,
  TaskItem,
  ToolCallTrace,
} from "@/types/workbench";
import { dismissRoomMessageToast } from "@/lib/room-toast";
import { pruneRoomThreadFromStore } from "../session-cleanup";
import {
  activeRoomAbortControllers,
  activeRoomThreadAbortControllers,
  activeSecretaryAbortControllers,
  activeTaskSessionAbortControllers,
  consumeSseResponse,
  upsertToolCallTrace,
} from "../sse-client";
import type { StreamingDraftState, WorkbenchGet, WorkbenchSet } from "../types";

export function createChatSlice(set: WorkbenchSet, get: WorkbenchGet) {
  const resolveExecutionContext = (
    scopeKey: string,
    surface: ExecutionSurface,
    workspaceId: string,
    fallbackModelOverride: { providerId: string; modelId: string } | null = null
  ) => {
    const { executionPrefsByScope, enabledConnectorsByWorkspace } = get();
    const scopePrefs = executionPrefsByScope[scopeKey];
    const wsConnectors = new Set(
      enabledConnectorsByWorkspace[workspaceId] ?? getDefaultWorkspaceConnectorIds()
    );
    const effectiveConnectors = (
      scopePrefs?.enabledConnectorIds ?? getDefaultConnectorIdsForSurface(surface)
    ).filter((id) => wsConnectors.has(id));
    const modelOverride =
      scopePrefs?.providerId && scopePrefs?.modelId
        ? { providerId: scopePrefs.providerId, modelId: scopePrefs.modelId }
        : fallbackModelOverride;
    return { scopePrefs, effectiveConnectors, modelOverride };
  };

  const dropRoomFromState = (roomId: string): void => {
    activeRoomAbortControllers.get(roomId)?.abort();
    activeRoomAbortControllers.delete(roomId);
    get().closeTab(`room:${roomId}`, { force: true });
    set((state) => {
      if (!state.store) return state;
      const nextRooms = state.store.rooms.filter((r) => r.id !== roomId);
      const nextMsgs = { ...state.store.messagesByRoom };
      delete nextMsgs[roomId];
      const nextReadAt = { ...(state.store.roomReadAtByRoom ?? {}) };
      delete nextReadAt[roomId];
      const nextStreaming = { ...state.streamingByRoom };
      delete nextStreaming[roomId];
      const nextErrors = { ...state.errorByRoom };
      delete nextErrors[roomId];
      const nextLastActiveRoomId =
        state.lastActiveRoomId === roomId
          ? (nextRooms.find((r) => r.workspaceId === state.activeWorkspaceId)?.id ?? "")
          : state.lastActiveRoomId;
      return {
        lastActiveRoomId: nextLastActiveRoomId,
        streamingByRoom: nextStreaming,
        errorByRoom: nextErrors,
        store: {
          ...state.store,
          rooms: nextRooms,
          messagesByRoom: nextMsgs,
          roomReadAtByRoom: nextReadAt,
        },
      };
    });
  };

  return {
    autoReplyAi: true,
    unreadDividerByRoom: {} as Record<
      string,
      { firstMessageId: string; count: number } | undefined
    >,
    draftsByRoom: {} as Record<string, ComposerValue>,
    streamingByRoom: {} as Record<string, StreamingDraftState>,
    errorByRoom: {} as Record<string, string | null>,
    draftsByRoomThread: {} as Record<string, ComposerValue>,
    streamingByRoomThread: {} as Record<string, StreamingDraftState>,
    loadingByRoomThread: {} as Record<string, boolean>,
    errorByRoomThread: {} as Record<string, string | null>,
    streamingByRoomTeamTask: {} as Record<string, StreamingDraftState>,
    errorByRoomTeamTask: {} as Record<string, string | null>,
    draftsByTaskSession: {} as Record<string, ComposerValue>,
    streamingByTaskSession: {} as Record<string, StreamingDraftState>,
    errorByTaskSession: {} as Record<string, string | null>,
    draftsBySecretary: {} as Record<string, ComposerValue>,
    streamingBySecretary: {} as Record<string, StreamingDraftState>,
    errorBySecretary: {} as Record<string, string | null>,
    secretaryModelByWorkspace: {} as Record<string, SecretaryModelOverride | null>,
    executionPrefsByScope: {} as Record<string, SessionExecutionPreferences>,
    enabledConnectorsByWorkspace: {} as Record<string, string[]>,
    contextUsageByScope: {} as Record<string, ContextUsageSnapshot | null>,
    commandNoticeByScope: {} as Record<string, { tone: "info" | "error"; text: string } | null>,

    // --- Group Chat Rooms ---

    sendMessage: async (
      roomId: string,
      payload: {
        content: string;
        mentions: string[];
        attachmentFileIds?: string[];
        replyToMessageId?: string;
      }
    ): Promise<void> => {
      const { store } = get();
      const targetRoom = store?.rooms.find((r) => r.id === roomId);
      const lowerMentions = new Set(payload.mentions.map((m) => m.toLowerCase()));
      const matchedAgent = targetRoom?.members.find(
        (m) =>
          m.kind === "agent" &&
          (lowerMentions.has(m.handle.toLowerCase()) || lowerMentions.has(m.name.toLowerCase()))
      );
      const roomAutoReply = (targetRoom?.aiReplyMode ?? "mention") === "auto";
      const triggerAi = Boolean(matchedAgent) || roomAutoReply;
      const scopeKey = `room:${roomId}`;
      const roomWorkspaceId = targetRoom?.workspaceId || get().activeWorkspaceId;
      const { effectiveConnectors } = resolveExecutionContext(scopeKey, "room", roomWorkspaceId);

      const hadExistingStream = Boolean(get().streamingByRoom[roomId]);
      const initialAgent =
        matchedAgent ?? targetRoom?.members.find((m) => m.kind === "agent") ?? null;

      set((state) => {
        const nextDividers = { ...state.unreadDividerByRoom };
        delete nextDividers[roomId];
        return {
          unreadDividerByRoom: nextDividers,
          errorByRoom: { ...state.errorByRoom, [roomId]: null },
          commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
          streamingByRoom:
            triggerAi && !hadExistingStream
              ? {
                  ...state.streamingByRoom,
                  [roomId]: {
                    agentName: initialAgent?.name ?? "Kova",
                    agentHandle: initialAgent?.handle ?? "kova",
                    content: "",
                    toolCalls: [],
                  },
                }
              : state.streamingByRoom,
        };
      });

      const controller = new AbortController();
      if (!hadExistingStream) {
        activeRoomAbortControllers.set(roomId, controller);
      }
      let handoffToRealtime = hadExistingStream;

      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: payload.content,
            mentions: payload.mentions,
            attachmentFileIds: payload.attachmentFileIds,
            replyToMessageId: payload.replyToMessageId,
            triggerAi,
            enabledConnectorIds: effectiveConnectors,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error ?? `发送消息失败 (${response.status})`);
        }

        await consumeSseResponse(response.body, (event, parsed) => {
          if (event === "queued") {
            const meta = parsed as {
              agentName?: string;
              agentHandle?: string;
              modelLabel?: string;
            };
            handoffToRealtime = true;
            activeRoomAbortControllers.delete(roomId);
            set((state) => ({
              streamingByRoom: {
                ...state.streamingByRoom,
                [roomId]: {
                  agentName: meta.agentName ?? "云端 Harness",
                  agentHandle: meta.agentHandle ?? "pi",
                  modelLabel: meta.modelLabel,
                  content: state.streamingByRoom[roomId]?.content ?? "",
                  toolCalls: state.streamingByRoom[roomId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "queued_followup") {
            const info = parsed as { message?: string };
            handoffToRealtime = true;
            if (activeRoomAbortControllers.get(roomId) === controller) {
              activeRoomAbortControllers.delete(roomId);
            }
            set((state) => ({
              commandNoticeByScope: {
                ...state.commandNoticeByScope,
                [scopeKey]: {
                  tone: "info",
                  text:
                    info.message ?? "AI 正在回复上一条消息，您的消息已发送并在完成后自动继续处理",
                },
              },
            }));
          } else if (event === "user_message" || event === "agent_message") {
            const msg = parsed as ChatMessageItem;
            set((state) => {
              if (!state.store) return state;
              const existing = state.store.messagesByRoom[roomId] ?? [];
              const prevReadIso = state.store.roomReadAtByRoom?.[roomId];
              const prevReadMs = prevReadIso ? new Date(prevReadIso).getTime() : 0;
              const msgMs = new Date(msg.createdAt).getTime();
              const nextReadIso =
                event === "user_message" && Number.isFinite(msgMs) && msgMs > prevReadMs
                  ? msg.createdAt
                  : prevReadIso;
              if (existing.some((item) => item.id === msg.id)) {
                return nextReadIso && nextReadIso !== prevReadIso
                  ? {
                      store: {
                        ...state.store,
                        roomReadAtByRoom: {
                          ...(state.store.roomReadAtByRoom ?? {}),
                          [roomId]: nextReadIso,
                        },
                      },
                    }
                  : state;
              }
              return {
                store: {
                  ...state.store,
                  messagesByRoom: {
                    ...state.store.messagesByRoom,
                    [roomId]: [...existing, msg],
                  },
                  ...(nextReadIso
                    ? {
                        roomReadAtByRoom: {
                          ...(state.store.roomReadAtByRoom ?? {}),
                          [roomId]: nextReadIso,
                        },
                      }
                    : {}),
                },
              };
            });
          } else if (event === "agent_start") {
            const meta = parsed as {
              agentName: string;
              agentHandle: string;
              modelLabel?: string;
            };
            set((state) => ({
              streamingByRoom: {
                ...state.streamingByRoom,
                [roomId]: {
                  agentName: meta.agentName,
                  agentHandle: meta.agentHandle,
                  modelLabel: meta.modelLabel,
                  content: state.streamingByRoom[roomId]?.content ?? "",
                  toolCalls: state.streamingByRoom[roomId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "delta") {
            const delta = parsed as { text?: string };
            if (!delta.text) return;
            set((state) => {
              const current = state.streamingByRoom[roomId] ?? {
                agentName: "Kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByRoom: {
                  ...state.streamingByRoom,
                  [roomId]: { ...current, content: current.content + delta.text },
                },
              };
            });
          } else if (event === "tool_start" || event === "tool_end") {
            const trace = parsed as ToolCallTrace;
            set((state) => {
              const current = state.streamingByRoom[roomId] ?? {
                agentName: "Kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByRoom: {
                  ...state.streamingByRoom,
                  [roomId]: {
                    ...current,
                    toolCalls: upsertToolCallTrace(current.toolCalls, trace),
                  },
                },
              };
            });
          } else if (event === "error") {
            const errData = parsed as { message?: string };
            set((state) => ({
              errorByRoom: {
                ...state.errorByRoom,
                [roomId]: errData.message ?? "AI 回复时发生错误",
              },
            }));
          } else if (event === "done") {
            const doneData = parsed as { contextUsage?: ContextUsageSnapshot | null };
            if (doneData.contextUsage) {
              set((state) => ({
                contextUsageByScope: {
                  ...state.contextUsageByScope,
                  [scopeKey]: doneData.contextUsage ?? null,
                },
              }));
            }
          }
        });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          set((state) => ({
            errorByRoom: {
              ...state.errorByRoom,
              [roomId]: error instanceof Error ? error.message : "发送消息失败",
            },
          }));
        }
      } finally {
        if (activeRoomAbortControllers.get(roomId) === controller) {
          activeRoomAbortControllers.delete(roomId);
        }
        if (!handoffToRealtime) {
          set((state) => {
            const next = { ...state.streamingByRoom };
            delete next[roomId];
            return { streamingByRoom: next };
          });
        }
      }
    },

    deleteRoomMessage: async (roomId: string, messageId: string): Promise<void> => {
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) return;
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            messagesByRoom: {
              ...state.store.messagesByRoom,
              [roomId]: (state.store.messagesByRoom[roomId] ?? []).filter(
                (m) => m.id !== messageId
              ),
            },
          },
        };
      });
    },

    clearRoomUnreadDivider: (roomId: string): void => {
      set((state) => {
        if (!state.unreadDividerByRoom[roomId]) return state;
        const next = { ...state.unreadDividerByRoom };
        delete next[roomId];
        return { unreadDividerByRoom: next };
      });
    },

    markRoomRead: async (roomId: string): Promise<void> => {
      dismissRoomMessageToast(roomId);
      const stateNow = get();
      const msgs = stateNow.store?.messagesByRoom[roomId] ?? [];
      const currentUserId = stateNow.currentUser?.id;
      const room = stateNow.store?.rooms.find((r) => r.id === roomId);
      const latestMsgMs = msgs.reduce((max, m) => {
        const ms = new Date(m.createdAt).getTime();
        return Number.isFinite(ms) && ms > max ? ms : max;
      }, 0);
      const prevReadIso = stateNow.store?.roomReadAtByRoom?.[roomId];
      const prevReadMs = prevReadIso ? new Date(prevReadIso).getTime() : 0;

      const isLoneInitialWelcome =
        prevReadMs === 0 &&
        msgs.length === 1 &&
        msgs[0].senderKind === "agent" &&
        Boolean(room) &&
        Math.abs(new Date(msgs[0].createdAt).getTime() - new Date(room!.createdAt).getTime()) <
          5_000;

      const unreadIncoming = isLoneInitialWelcome
        ? []
        : msgs.filter((m) => {
            if (currentUserId && m.senderId === currentUserId) return false;
            const ms = new Date(m.createdAt).getTime();
            return prevReadMs === 0 || ms > prevReadMs;
          });

      const nextDivider =
        unreadIncoming.length > 0
          ? { firstMessageId: unreadIncoming[0].id, count: unreadIncoming.length }
          : undefined;

      const optimisticMs = Math.max(latestMsgMs, prevReadMs);
      if (optimisticMs > 0 || nextDivider) {
        const optimisticIso = optimisticMs > 0 ? new Date(optimisticMs).toISOString() : undefined;
        set((state) => {
          if (!state.store) return state;
          const existingDivider = state.unreadDividerByRoom[roomId];
          const mergedDivider =
            nextDivider && existingDivider
              ? {
                  firstMessageId: existingDivider.firstMessageId,
                  count: existingDivider.count + nextDivider.count,
                }
              : (nextDivider ?? existingDivider);
          return {
            unreadDividerByRoom: mergedDivider
              ? { ...state.unreadDividerByRoom, [roomId]: mergedDivider }
              : state.unreadDividerByRoom,
            store: optimisticIso
              ? {
                  ...state.store,
                  roomReadAtByRoom: {
                    ...(state.store.roomReadAtByRoom ?? {}),
                    [roomId]: optimisticIso,
                  },
                }
              : state.store,
          };
        });
      }
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/read`, {
          method: "POST",
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as { lastReadAt?: string };
        if (typeof data.lastReadAt === "string" && data.lastReadAt) {
          const serverIso = data.lastReadAt;
          const serverMs = new Date(serverIso).getTime();
          set((state) => {
            if (!state.store) return state;
            const currentIso = state.store.roomReadAtByRoom?.[roomId];
            const currentMs = currentIso ? new Date(currentIso).getTime() : 0;
            if (!Number.isFinite(serverMs) || currentMs > serverMs) {
              return state;
            }
            return {
              store: {
                ...state.store,
                roomReadAtByRoom: {
                  ...(state.store.roomReadAtByRoom ?? {}),
                  [roomId]: serverIso,
                },
              },
            };
          });
        }
      } catch {
        // Ignore transient network failures
      }
    },

    abortStreaming: (roomId: string) => {
      activeRoomAbortControllers.get(roomId)?.abort();
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `room:${roomId}` }),
      }).catch(() => {});
    },

    resetRoom: async (roomId: string): Promise<void> => {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/reset`, {
        method: "POST",
      });
      if (!response.ok) return;
      set((state) => {
        if (!state.store) return state;
        const nextDividers = { ...state.unreadDividerByRoom };
        delete nextDividers[roomId];
        return {
          unreadDividerByRoom: nextDividers,
          store: {
            ...state.store,
            messagesByRoom: {
              ...state.store.messagesByRoom,
              [roomId]: [],
            },
            threadsByRoom: {
              ...(state.store.threadsByRoom ?? {}),
              [roomId]: [],
            },
          },
          errorByRoom: { ...state.errorByRoom, [roomId]: null },
        };
      });
    },

    loadRoomThreads: async (roomId: string): Promise<void> => {
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/threads`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          threads?: RoomThreadItem[];
          tasksByThread?: Record<string, RoomTeamTaskItem[]>;
        };
        if (!Array.isArray(data.threads)) return;
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [roomId]: data.threads!,
              },
              ...(data.tasksByThread
                ? {
                    teamTasksByThread: {
                      ...(state.store.teamTasksByThread ?? {}),
                      ...data.tasksByThread,
                    },
                  }
                : {}),
            },
          };
        });
      } catch {
        // Keep existing threads on transient failure
      }
    },

    loadRoomThreadMessages: async (roomId: string, threadId: string): Promise<void> => {
      set((state) => ({
        loadingByRoomThread: { ...state.loadingByRoomThread, [threadId]: true },
        errorByRoomThread: { ...state.errorByRoomThread, [threadId]: null },
      }));
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(threadId)}/messages`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
          set((state) => ({
            errorByRoomThread: {
              ...state.errorByRoomThread,
              [threadId]: errPayload.error ?? `加载会话历史失败 (${res.status})`,
            },
          }));
          return;
        }
        const data = (await res.json()) as {
          thread?: RoomThreadItem;
          tasks?: RoomTeamTaskItem[];
          messages?: RoomThreadMessageItem[];
        };
        set((state) => {
          if (!state.store) return state;
          const existingThreads = state.store.threadsByRoom?.[roomId] ?? [];
          const nextThreads = data.thread
            ? existingThreads.some((t) => t.id === data.thread!.id)
              ? existingThreads.map((t) => (t.id === data.thread!.id ? data.thread! : t))
              : [data.thread, ...existingThreads]
            : existingThreads;
          return {
            store: {
              ...state.store,
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [roomId]: nextThreads,
              },
              ...(Array.isArray(data.tasks)
                ? {
                    teamTasksByThread: {
                      ...(state.store.teamTasksByThread ?? {}),
                      [threadId]: data.tasks,
                    },
                  }
                : {}),
              threadMessagesByThread: {
                ...(state.store.threadMessagesByThread ?? {}),
                [threadId]: data.messages ?? [],
              },
            },
          };
        });
      } catch (error) {
        set((state) => ({
          errorByRoomThread: {
            ...state.errorByRoomThread,
            [threadId]: error instanceof Error ? error.message : "加载会话历史失败",
          },
        }));
      } finally {
        set((state) => ({
          loadingByRoomThread: { ...state.loadingByRoomThread, [threadId]: false },
        }));
      }
    },

    sendRoomThreadMessage: async (
      roomId: string,
      threadId: string,
      content: string,
      attachmentFileIds?: string[]
    ): Promise<void> => {
      const { store } = get();
      const targetRoom = store?.rooms.find((r) => r.id === roomId);
      const thread = (store?.threadsByRoom?.[roomId] ?? []).find((t) => t.id === threadId);
      const scopeKey = `room-thread:${threadId}`;
      const roomWorkspaceId = targetRoom?.workspaceId || get().activeWorkspaceId;
      const { scopePrefs, effectiveConnectors, modelOverride } = resolveExecutionContext(
        scopeKey,
        "room_thread",
        roomWorkspaceId
      );

      set((state) => ({
        errorByRoomThread: { ...state.errorByRoomThread, [threadId]: null },
        commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
        streamingByRoomThread: {
          ...state.streamingByRoomThread,
          [threadId]: {
            agentName: thread?.agentName ?? "Agent",
            agentHandle: thread?.agentHandle ?? "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          },
        },
      }));

      const controller = new AbortController();
      activeRoomThreadAbortControllers.set(threadId, controller);
      let handoffToRealtime = false;

      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(threadId)}/messages`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content,
              attachmentFileIds,
              modelOverride,
              thinkingLevel: scopePrefs?.thinkingLevel,
              enabledConnectorIds: effectiveConnectors,
            }),
            signal: controller.signal,
          }
        );

        if (!response.ok || !response.body) {
          const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error ?? `发送消息失败 (${response.status})`);
        }

        await consumeSseResponse(response.body, (event, parsed) => {
          if (event === "queued") {
            const meta = parsed as {
              agentName?: string;
              agentHandle?: string;
              modelLabel?: string;
            };
            handoffToRealtime = true;
            activeRoomThreadAbortControllers.delete(threadId);
            set((state) => ({
              streamingByRoomThread: {
                ...state.streamingByRoomThread,
                [threadId]: {
                  agentName: meta.agentName ?? thread?.agentName ?? "Agent",
                  agentHandle: meta.agentHandle ?? thread?.agentHandle ?? "agent",
                  modelLabel: meta.modelLabel,
                  content: state.streamingByRoomThread[threadId]?.content ?? "",
                  thinking: state.streamingByRoomThread[threadId]?.thinking ?? "",
                  toolCalls: state.streamingByRoomThread[threadId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "user_message") {
            const msg = parsed as RoomThreadMessageItem;
            set((state) => {
              if (!state.store) return state;
              const existing = state.store.threadMessagesByThread?.[threadId] ?? [];
              if (existing.some((m) => m.id === msg.id)) return state;
              return {
                store: {
                  ...state.store,
                  threadMessagesByThread: {
                    ...(state.store.threadMessagesByThread ?? {}),
                    [threadId]: [...existing, msg],
                  },
                },
              };
            });
          } else if (event === "agent_start") {
            const meta = parsed as {
              agentName: string;
              agentHandle: string;
              modelLabel?: string;
            };
            set((state) => ({
              streamingByRoomThread: {
                ...state.streamingByRoomThread,
                [threadId]: {
                  agentName: meta.agentName,
                  agentHandle: meta.agentHandle,
                  modelLabel: meta.modelLabel,
                  content: state.streamingByRoomThread[threadId]?.content ?? "",
                  thinking: state.streamingByRoomThread[threadId]?.thinking ?? "",
                  toolCalls: state.streamingByRoomThread[threadId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "error") {
            const errData = parsed as { message?: string };
            set((state) => ({
              errorByRoomThread: {
                ...state.errorByRoomThread,
                [threadId]: errData.message ?? "执行时发生错误",
              },
            }));
          }
        });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          set((state) => ({
            errorByRoomThread: {
              ...state.errorByRoomThread,
              [threadId]: error instanceof Error ? error.message : "发送消息失败",
            },
          }));
        }
      } finally {
        if (activeRoomThreadAbortControllers.get(threadId) === controller) {
          activeRoomThreadAbortControllers.delete(threadId);
        }
        if (!handoffToRealtime) {
          set((state) => {
            const next = { ...state.streamingByRoomThread };
            delete next[threadId];
            return { streamingByRoomThread: next };
          });
        }
      }
    },

    abortRoomThreadStreaming: (threadId: string) => {
      activeRoomThreadAbortControllers.get(threadId)?.abort();
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `room-thread:${threadId}` }),
      }).catch(() => {});
    },

    promoteRoomMessageToThread: async (
      roomId: string,
      messageId: string
    ): Promise<{ ok: boolean; thread?: RoomThreadItem; error?: string }> => {
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/promote`,
          { method: "POST" }
        );
        const data = (await res.json()) as { thread?: RoomThreadItem; error?: string };
        if (!res.ok || !data.thread) {
          return { ok: false, error: data.error ?? "转入二级会话失败" };
        }
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.threadsByRoom?.[roomId] ?? [];
          if (existing.some((t) => t.id === data.thread!.id)) return state;
          return {
            store: {
              ...state.store,
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [roomId]: [data.thread!, ...existing],
              },
            },
          };
        });
        return { ok: true, thread: data.thread };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "转入二级会话失败",
        };
      }
    },

    previewRoomThreadShare: async (
      roomId: string,
      threadId: string
    ): Promise<{ ok: boolean; summary?: string; error?: string }> => {
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(threadId)}/share`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "preview" }),
          }
        );
        const data = (await res.json()) as { summary?: string; error?: string };
        if (!res.ok || typeof data.summary !== "string") {
          return { ok: false, error: data.error ?? "生成总结失败" };
        }
        return { ok: true, summary: data.summary };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "生成总结失败",
        };
      }
    },

    publishRoomThreadShare: async (
      roomId: string,
      threadId: string,
      content: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(threadId)}/share`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "publish", content }),
          }
        );
        const data = (await res.json()) as {
          message?: ChatMessageItem;
          thread?: RoomThreadItem;
          error?: string;
        };
        if (!res.ok) {
          return { ok: false, error: data.error ?? "分享到群聊失败" };
        }
        set((state) => {
          if (!state.store) return state;
          const existingMsgs = state.store.messagesByRoom[roomId] ?? [];
          const nextMsgs =
            data.message && !existingMsgs.some((m) => m.id === data.message!.id)
              ? [...existingMsgs, data.message]
              : existingMsgs;
          const existingThreads = state.store.threadsByRoom?.[roomId] ?? [];
          const nextThreads = data.thread
            ? existingThreads.map((t) => (t.id === data.thread!.id ? data.thread! : t))
            : existingThreads;
          return {
            store: {
              ...state.store,
              messagesByRoom: {
                ...state.store.messagesByRoom,
                [roomId]: nextMsgs,
              },
              threadsByRoom: {
                ...(state.store.threadsByRoom ?? {}),
                [roomId]: nextThreads,
              },
            },
          };
        });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "分享到群聊失败",
        };
      }
    },

    updateRoom: async (
      roomId: string,
      patch: {
        name?: string;
        description?: string | null;
        announcement?: string | null;
        aiReplyMode?: RoomAiReplyMode;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await response.json()) as { room?: Room; error?: string };
        if (!response.ok || !data.room) {
          return { ok: false, error: data.error ?? `更新群聊失败 (${response.status})` };
        }
        const updated = data.room;
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              rooms: state.store.rooms.map((r) =>
                r.id === updated.id
                  ? { ...updated, myLocalWorkingDirectory: r.myLocalWorkingDirectory }
                  : r
              ),
            },
          };
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "更新群聊失败" };
      }
    },

    updateMyRoomPreferences: async (
      roomId: string,
      patch: { localWorkingDirectory: string | null }
    ): Promise<{ ok: boolean; localWorkingDirectory?: string | null; error?: string }> => {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/preferences`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await response.json().catch(() => ({}))) as {
          localWorkingDirectory?: string | null;
          error?: string;
        };
        if (!response.ok) {
          return {
            ok: false,
            error: data.error ?? `更新个人群工作目录失败 (${response.status})`,
          };
        }
        const nextDir = data.localWorkingDirectory ?? undefined;
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              rooms: state.store.rooms.map((r) =>
                r.id === roomId ? { ...r, myLocalWorkingDirectory: nextDir } : r
              ),
            },
          };
        });
        return { ok: true, localWorkingDirectory: data.localWorkingDirectory ?? null };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "更新个人群工作目录失败",
        };
      }
    },

    deleteRoom: async (roomId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
          method: "DELETE",
        });
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          return { ok: false, error: data.error ?? `删除群聊失败 (${response.status})` };
        }
        dropRoomFromState(roomId);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "删除群聊失败" };
      }
    },

    addRoomMember: async (
      roomId: string,
      input:
        | { kind: "custom_agent"; agentId: string }
        | { kind: "local_runtime"; runtimeId: string }
        | { kind: "human"; userId: string }
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/members`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as { room?: Room; error?: string };
        if (!response.ok || !data.room) {
          return { ok: false, error: data.error ?? `添加成员失败 (${response.status})` };
        }
        const updated = data.room;
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              rooms: state.store.rooms.map((r) =>
                r.id === updated.id
                  ? { ...updated, myLocalWorkingDirectory: r.myLocalWorkingDirectory }
                  : r
              ),
            },
          };
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "添加成员失败" };
      }
    },

    removeRoomMember: async (
      roomId: string,
      memberId: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(memberId)}`,
          { method: "DELETE" }
        );
        const data = (await response.json()) as { room?: Room; error?: string };
        if (!response.ok || !data.room) {
          return { ok: false, error: data.error ?? `移出成员失败 (${response.status})` };
        }
        const updated = data.room;
        const currentUser = get().currentUser;
        const stillMember =
          !currentUser ||
          updated.members.some((m) => m.kind === "human" && m.id === currentUser.id);
        if (!stillMember) {
          dropRoomFromState(roomId);
          return { ok: true };
        }
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              rooms: state.store.rooms.map((r) =>
                r.id === updated.id
                  ? { ...updated, myLocalWorkingDirectory: r.myLocalWorkingDirectory }
                  : r
              ),
            },
          };
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "移出成员失败" };
      }
    },

    // --- Task Execution Sessions ---

    sendTaskSessionMessage: async (
      sessionId: string,
      content: string,
      attachmentFileIds?: string[]
    ): Promise<void> => {
      const trimmed = content.trim();
      const hasAttachments = Boolean(attachmentFileIds && attachmentFileIds.length > 0);
      if (!trimmed && !hasAttachments) return;

      const scopeKey = `task-session:${sessionId}`;
      const targetSession = (get().store?.taskSessions ?? []).find((s) => s.id === sessionId);
      const wsId = targetSession?.workspaceId || get().activeWorkspaceId;
      const { scopePrefs, effectiveConnectors, modelOverride } = resolveExecutionContext(
        scopeKey,
        "task_session",
        wsId
      );

      set((state) => ({
        errorByTaskSession: { ...state.errorByTaskSession, [sessionId]: null },
        commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
        streamingByTaskSession: {
          ...state.streamingByTaskSession,
          [sessionId]: {
            agentName: "Kova",
            agentHandle: "kova",
            content: "",
            toolCalls: [],
          },
        },
      }));

      const controller = new AbortController();
      activeTaskSessionAbortControllers.set(sessionId, controller);
      let handoffToRealtime = false;

      try {
        const response = await fetch(
          `/api/task-sessions/${encodeURIComponent(sessionId)}/messages`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: trimmed,
              attachmentFileIds,
              modelOverride,
              thinkingLevel: scopePrefs?.thinkingLevel,
              enabledConnectorIds: effectiveConnectors,
            }),
            signal: controller.signal,
          }
        );

        if (!response.ok || !response.body) {
          const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error ?? `发送消息失败 (${response.status})`);
        }

        await consumeSseResponse(response.body, (event, parsed) => {
          if (event === "queued") {
            const meta = parsed as {
              agentName?: string;
              agentHandle?: string;
              modelLabel?: string;
            };
            handoffToRealtime = true;
            activeTaskSessionAbortControllers.delete(sessionId);
            set((state) => ({
              streamingByTaskSession: {
                ...state.streamingByTaskSession,
                [sessionId]: {
                  agentName: meta.agentName ?? "本地 CLI",
                  agentHandle: meta.agentHandle ?? "local",
                  modelLabel: meta.modelLabel,
                  content: state.streamingByTaskSession[sessionId]?.content ?? "",
                  toolCalls: state.streamingByTaskSession[sessionId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "user_message" || event === "agent_message") {
            const msg = parsed as ChatMessageItem;
            set((state) => {
              if (!state.store) return state;
              const sessions = state.store.taskSessions ?? [];
              return {
                store: {
                  ...state.store,
                  taskSessions: sessions.map((session) => {
                    if (session.id !== sessionId) return session;
                    if (session.messages.some((item) => item.id === msg.id)) return session;
                    return {
                      ...session,
                      modelLabel: msg.modelLabel ?? session.modelLabel,
                      updatedAt: msg.createdAt,
                      messages: [...session.messages, msg],
                    };
                  }),
                },
              };
            });
          } else if (event === "agent_start") {
            const meta = parsed as {
              agentName: string;
              agentHandle: string;
              modelLabel?: string;
            };
            set((state) => ({
              streamingByTaskSession: {
                ...state.streamingByTaskSession,
                [sessionId]: {
                  agentName: meta.agentName,
                  agentHandle: meta.agentHandle,
                  modelLabel: meta.modelLabel,
                  content: state.streamingByTaskSession[sessionId]?.content ?? "",
                  toolCalls: state.streamingByTaskSession[sessionId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "delta") {
            const delta = parsed as { text?: string };
            if (!delta.text) return;
            set((state) => {
              const current = state.streamingByTaskSession[sessionId] ?? {
                agentName: "Kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByTaskSession: {
                  ...state.streamingByTaskSession,
                  [sessionId]: { ...current, content: current.content + delta.text },
                },
              };
            });
          } else if (event === "tool_start" || event === "tool_end") {
            const trace = parsed as ToolCallTrace;
            set((state) => {
              const current = state.streamingByTaskSession[sessionId] ?? {
                agentName: "Kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByTaskSession: {
                  ...state.streamingByTaskSession,
                  [sessionId]: {
                    ...current,
                    toolCalls: upsertToolCallTrace(current.toolCalls, trace),
                  },
                },
              };
            });
          } else if (event === "task_asset") {
            const payload = parsed as { task: TaskItem; asset: TaskAsset };
            set((state) => {
              if (!state.store) return state;
              return {
                store: {
                  ...state.store,
                  tasks: state.store.tasks.map((item) =>
                    item.id === payload.task.id ? payload.task : item
                  ),
                },
              };
            });
          } else if (event === "error") {
            const errData = parsed as { message?: string };
            set((state) => ({
              errorByTaskSession: {
                ...state.errorByTaskSession,
                [sessionId]: errData.message ?? "AI 回复时发生错误",
              },
            }));
          } else if (event === "done") {
            const doneData = parsed as { contextUsage?: ContextUsageSnapshot | null };
            if (doneData.contextUsage) {
              set((state) => ({
                contextUsageByScope: {
                  ...state.contextUsageByScope,
                  [scopeKey]: doneData.contextUsage ?? null,
                },
              }));
            }
          }
        });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          set((state) => ({
            errorByTaskSession: {
              ...state.errorByTaskSession,
              [sessionId]: error instanceof Error ? error.message : "发送消息失败",
            },
          }));
        }
      } finally {
        activeTaskSessionAbortControllers.delete(sessionId);
        if (!handoffToRealtime) {
          set((state) => {
            const next = { ...state.streamingByTaskSession };
            delete next[sessionId];
            return { streamingByTaskSession: next };
          });
        }
      }
    },

    abortTaskSessionStreaming: (sessionId: string) => {
      activeTaskSessionAbortControllers.get(sessionId)?.abort();
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `task-session:${sessionId}` }),
      }).catch(() => {});
    },

    // --- Private kova Secretary ---

    sendSecretaryMessage: async (
      workspaceId: string,
      content: string,
      attachmentFileIds?: string[]
    ): Promise<void> => {
      const trimmed = content.trim();
      const hasAttachments = Boolean(attachmentFileIds && attachmentFileIds.length > 0);
      if (!trimmed && !hasAttachments) return;

      activeSecretaryAbortControllers.get(workspaceId)?.abort();
      const controller = new AbortController();
      activeSecretaryAbortControllers.set(workspaceId, controller);

      const scopeKey = `secretary:${workspaceId}`;
      const legacyOverride = get().secretaryModelByWorkspace[workspaceId] ?? null;
      const { scopePrefs, effectiveConnectors, modelOverride } = resolveExecutionContext(
        scopeKey,
        "secretary",
        workspaceId,
        legacyOverride
      );

      set((state) => ({
        errorBySecretary: { ...state.errorBySecretary, [workspaceId]: null },
        commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
        streamingBySecretary: {
          ...state.streamingBySecretary,
          [workspaceId]: {
            agentName: "kova",
            agentHandle: "kova",
            content: "",
            toolCalls: [],
          },
        },
      }));

      const clearStreaming = (): void => {
        set((state) => {
          const next = { ...state.streamingBySecretary };
          delete next[workspaceId];
          return { streamingBySecretary: next };
        });
      };

      const appendMessage = (message: SecretaryMessageItem): void => {
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.secretaryMessagesByWorkspace?.[workspaceId] ?? [];
          if (existing.some((m) => m.id === message.id)) return state;
          return {
            store: {
              ...state.store,
              secretaryMessagesByWorkspace: {
                ...(state.store.secretaryMessagesByWorkspace ?? {}),
                [workspaceId]: [...existing, message],
              },
            },
          };
        });
      };

      let handoffToRealtime = false;

      try {
        const response = await fetch("/api/secretary/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId,
            content: trimmed,
            attachmentFileIds,
            modelOverride,
            thinkingLevel: scopePrefs?.thinkingLevel,
            enabledConnectorIds: effectiveConnectors,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let errText = `发送失败 (${response.status})`;
          try {
            const payload = (await response.json()) as { error?: string };
            if (payload.error) errText = payload.error;
          } catch {
            // Keep default message
          }
          set((state) => ({
            errorBySecretary: { ...state.errorBySecretary, [workspaceId]: errText },
          }));
          clearStreaming();
          return;
        }

        await consumeSseResponse(response.body, (event, parsed) => {
          const data = parsed as Record<string, unknown>;
          if (event === "queued") {
            handoffToRealtime = true;
            if (activeSecretaryAbortControllers.get(workspaceId) === controller) {
              activeSecretaryAbortControllers.delete(workspaceId);
            }
            set((state) => ({
              streamingBySecretary: {
                ...state.streamingBySecretary,
                [workspaceId]: {
                  agentName: String(data.agentName ?? "kova"),
                  agentHandle: String(data.agentHandle ?? "kova"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingBySecretary[workspaceId]?.content ?? "",
                  toolCalls: state.streamingBySecretary[workspaceId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "user_message" && data.message) {
            appendMessage(data.message as SecretaryMessageItem);
          } else if (event === "stream_start") {
            set((state) => ({
              streamingBySecretary: {
                ...state.streamingBySecretary,
                [workspaceId]: {
                  agentName: String(data.agentName ?? "kova"),
                  agentHandle: String(data.agentHandle ?? "kova"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingBySecretary[workspaceId]?.content ?? "",
                  toolCalls: state.streamingBySecretary[workspaceId]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "delta" && typeof data.text === "string") {
            const deltaText = data.text;
            set((state) => {
              const current = state.streamingBySecretary[workspaceId] ?? {
                agentName: "kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingBySecretary: {
                  ...state.streamingBySecretary,
                  [workspaceId]: { ...current, content: current.content + deltaText },
                },
              };
            });
          } else if (event === "tool" && data.trace) {
            const trace = data.trace as ToolCallTrace;
            set((state) => {
              const current = state.streamingBySecretary[workspaceId] ?? {
                agentName: "kova",
                agentHandle: "kova",
                content: "",
                toolCalls: [],
              };
              return {
                streamingBySecretary: {
                  ...state.streamingBySecretary,
                  [workspaceId]: {
                    ...current,
                    toolCalls: upsertToolCallTrace(current.toolCalls, trace),
                  },
                },
              };
            });
          } else if (event === "assistant_message" && data.message) {
            appendMessage(data.message as SecretaryMessageItem);
          } else if (event === "error" && typeof data.message === "string") {
            set((state) => ({
              errorBySecretary: {
                ...state.errorBySecretary,
                [workspaceId]: data.message as string,
              },
            }));
          } else if (event === "done" && data.contextUsage) {
            set((state) => ({
              contextUsageByScope: {
                ...state.contextUsageByScope,
                [scopeKey]: data.contextUsage as ContextUsageSnapshot | null,
              },
            }));
          }
        });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          set((state) => ({
            errorBySecretary: {
              ...state.errorBySecretary,
              [workspaceId]: error instanceof Error ? error.message : "与 kova 对话时发生网络错误",
            },
          }));
        }
      } finally {
        if (activeSecretaryAbortControllers.get(workspaceId) === controller) {
          activeSecretaryAbortControllers.delete(workspaceId);
        }
        if (!handoffToRealtime) {
          clearStreaming();
        }
      }
    },

    abortSecretaryStreaming: (workspaceId: string) => {
      const controller = activeSecretaryAbortControllers.get(workspaceId);
      if (controller) {
        controller.abort();
        activeSecretaryAbortControllers.delete(workspaceId);
      }
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `secretary:${workspaceId}` }),
      });
      set((state) => {
        const next = { ...state.streamingBySecretary };
        delete next[workspaceId];
        return { streamingBySecretary: next };
      });
    },

    resetSecretary: async (workspaceId: string): Promise<void> => {
      const response = await fetch("/api/secretary/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (!response.ok) return;
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            secretaryMessagesByWorkspace: {
              ...(state.store.secretaryMessagesByWorkspace ?? {}),
              [workspaceId]: [],
            },
          },
          errorBySecretary: { ...state.errorBySecretary, [workspaceId]: null },
        };
      });
    },

    // --- Drafts, Execution Preferences, Connectors & Pi Commands ---

    toggleAutoReplyAi: () => set((state) => ({ autoReplyAi: !state.autoReplyAi })),
    setRoomDraft: (roomId: string, value: ComposerValue) =>
      set((state) => ({ draftsByRoom: { ...state.draftsByRoom, [roomId]: value } })),
    setTaskSessionDraft: (sessionId: string, value: ComposerValue) =>
      set((state) => ({
        draftsByTaskSession: { ...state.draftsByTaskSession, [sessionId]: value },
      })),
    setSecretaryDraft: (workspaceId: string, value: ComposerValue) =>
      set((state) => ({
        draftsBySecretary: { ...state.draftsBySecretary, [workspaceId]: value },
      })),
    setRoomThreadDraft: (threadId: string, value: ComposerValue) =>
      set((state) => ({
        draftsByRoomThread: { ...state.draftsByRoomThread, [threadId]: value },
      })),
    setSecretaryModelOverride: (workspaceId: string, override: SecretaryModelOverride | null) =>
      set((state) => ({
        secretaryModelByWorkspace: { ...state.secretaryModelByWorkspace, [workspaceId]: override },
      })),

    setScopeExecutionPrefs: (scopeKey: string, patch: Partial<SessionExecutionPreferences>) =>
      set((state) => ({
        executionPrefsByScope: {
          ...state.executionPrefsByScope,
          [scopeKey]: { ...state.executionPrefsByScope[scopeKey], ...patch },
        },
      })),

    toggleScopeConnector: (
      scopeKey: string,
      surface: ExecutionSurface,
      workspaceId: string,
      connectorId: string,
      enabled: boolean
    ) =>
      set((state) => {
        const currentPrefs = state.executionPrefsByScope[scopeKey];
        const wsConnectors = new Set(
          state.enabledConnectorsByWorkspace[workspaceId] ?? getDefaultWorkspaceConnectorIds()
        );
        const currentIds = (
          currentPrefs?.enabledConnectorIds ?? getDefaultConnectorIdsForSurface(surface)
        ).filter((id) => wsConnectors.has(id));
        const nextSet = new Set(currentIds);
        if (enabled) nextSet.add(connectorId);
        else nextSet.delete(connectorId);

        return {
          executionPrefsByScope: {
            ...state.executionPrefsByScope,
            [scopeKey]: {
              ...currentPrefs,
              enabledConnectorIds: Array.from(nextSet),
            },
          },
        };
      }),

    toggleWorkspaceConnector: async (
      workspaceId: string,
      connectorId: string,
      enabled: boolean
    ): Promise<{ ok: boolean; error?: string }> => {
      const prevState = get();
      const prevList =
        prevState.enabledConnectorsByWorkspace[workspaceId] ??
        prevState.store?.workspaces.find((w) => w.id === workspaceId)?.enabledConnectorIds ??
        getDefaultWorkspaceConnectorIds();
      const nextSet = new Set(prevList);
      if (enabled) nextSet.add(connectorId);
      else nextSet.delete(connectorId);
      const nextList = Array.from(nextSet);

      set((state) => ({
        enabledConnectorsByWorkspace: {
          ...state.enabledConnectorsByWorkspace,
          [workspaceId]: nextList,
        },
        ...(state.store
          ? {
              store: {
                ...state.store,
                workspaces: state.store.workspaces.map((w) =>
                  w.id === workspaceId ? { ...w, enabledConnectorIds: nextList } : w
                ),
              },
            }
          : {}),
      }));

      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/connectors`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabledConnectorIds: nextList }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          enabledConnectorIds?: string[];
          error?: string;
        };
        if (!res.ok) {
          set((state) => ({
            enabledConnectorsByWorkspace: {
              ...state.enabledConnectorsByWorkspace,
              [workspaceId]: prevList,
            },
            ...(state.store
              ? {
                  store: {
                    ...state.store,
                    workspaces: state.store.workspaces.map((w) =>
                      w.id === workspaceId ? { ...w, enabledConnectorIds: prevList } : w
                    ),
                  },
                }
              : {}),
          }));
          return { ok: false, error: data.error ?? `保存连接器配置失败 (${res.status})` };
        }
        if (Array.isArray(data.enabledConnectorIds)) {
          set((state) => ({
            enabledConnectorsByWorkspace: {
              ...state.enabledConnectorsByWorkspace,
              [workspaceId]: data.enabledConnectorIds!,
            },
            ...(state.store
              ? {
                  store: {
                    ...state.store,
                    workspaces: state.store.workspaces.map((w) =>
                      w.id === workspaceId
                        ? { ...w, enabledConnectorIds: data.enabledConnectorIds }
                        : w
                    ),
                  },
                }
              : {}),
          }));
        }
        return { ok: true };
      } catch (error) {
        set((state) => ({
          enabledConnectorsByWorkspace: {
            ...state.enabledConnectorsByWorkspace,
            [workspaceId]: prevList,
          },
        }));
        return { ok: false, error: error instanceof Error ? error.message : "保存连接器配置失败" };
      }
    },

    runPiCommand: async ({
      command,
      scopeType,
      scopeId,
      workspaceId,
      customInstructions,
    }: {
      command: "compact" | "session";
      scopeType: ExecutionSurface;
      scopeId: string;
      workspaceId: string;
      customInstructions?: string;
    }): Promise<boolean> => {
      const agentSessionTargetKey =
        scopeType === "agent_chat" &&
        !scopeId.startsWith("custom:") &&
        !scopeId.startsWith("runtime:")
          ? (get().store?.agentChatSessions?.find((s) => s.id === scopeId)?.targetKey ?? scopeId)
          : scopeId;
      const scopeKey =
        scopeType === "room"
          ? `room:${scopeId}`
          : scopeType === "room_thread"
            ? `room-thread:${scopeId}`
            : scopeType === "task_session"
              ? `task-session:${scopeId}`
              : scopeType === "agent_chat"
                ? `agent-chat:${agentSessionTargetKey}`
                : `secretary:${workspaceId}`;
      const { scopePrefs, effectiveConnectors, modelOverride } = resolveExecutionContext(
        scopeKey,
        scopeType,
        workspaceId
      );

      set((state) => ({
        commandNoticeByScope: {
          ...state.commandNoticeByScope,
          [scopeKey]: {
            tone: "info",
            text: command === "compact" ? "正在压缩会话上下文…" : "正在读取会话上下文统计…",
          },
        },
      }));

      try {
        const response = await fetch("/api/pi-commands", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            command,
            scopeType,
            scopeId,
            workspaceId,
            customInstructions,
            modelOverride,
            thinkingLevel: scopePrefs?.thinkingLevel,
            enabledConnectorIds: effectiveConnectors,
          }),
        });
        const data = (await response.json()) as {
          ok?: boolean;
          message?: string;
          stats?: { contextUsage?: ContextUsageSnapshot | null };
          error?: string;
        };

        if (!response.ok || !data.ok) {
          set((state) => ({
            commandNoticeByScope: {
              ...state.commandNoticeByScope,
              [scopeKey]: { tone: "error", text: data.error ?? "命令执行失败" },
            },
          }));
          return false;
        }

        set((state) => ({
          contextUsageByScope: data.stats?.contextUsage
            ? { ...state.contextUsageByScope, [scopeKey]: data.stats.contextUsage }
            : state.contextUsageByScope,
          commandNoticeByScope: {
            ...state.commandNoticeByScope,
            [scopeKey]: { tone: "info", text: data.message ?? "命令已执行" },
          },
        }));
        return true;
      } catch (error) {
        set((state) => ({
          commandNoticeByScope: {
            ...state.commandNoticeByScope,
            [scopeKey]: {
              tone: "error",
              text: error instanceof Error ? error.message : "命令执行失败",
            },
          },
        }));
        return false;
      }
    },

    clearCommandNotice: (scopeKey: string) =>
      set((state) => ({
        commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
      })),

    deleteRoomThread: async (roomId: string, threadId: string): Promise<boolean> => {
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(threadId)}`,
          { method: "DELETE" }
        );
        if (!response.ok) return false;
        pruneRoomThreadFromStore(set, get, roomId, threadId);
        return true;
      } catch {
        return false;
      }
    },
  };
}
