import type { ComposerValue } from "@/components/ui/composer";
import { getExecutionModelOverride } from "@/lib/execution-preferences";
import {
  getDefaultConnectorIdsForSurface,
  getDefaultWorkspaceConnectorIds,
  type ContextUsageSnapshot,
} from "@kova/protocol";
import type {
  AgentChatMessageItem,
  AgentChatSession,
  CustomAgentItem,
  ToolCallTrace,
} from "@/types/workbench";
import { pruneAgentChatSessionFromStore } from "../session-cleanup";
import {
  activeAgentChatAbortControllers,
  appendThinkingToTrace,
  consumeSseResponse,
  sealOpenThinkingInTrace,
  upsertToolCallTrace,
} from "../sse-client";
import type { StreamingDraftState, WorkbenchGet, WorkbenchSet } from "../types";

export function createAgentChatSlice(set: WorkbenchSet, get: WorkbenchGet) {
  const upsertAgentInStore = (agent: CustomAgentItem): void => {
    set((state) => {
      if (!state.store) return state;
      const existing = state.store.agents ?? [];
      const idx = existing.findIndex((a) => a.id === agent.id);
      return {
        store: {
          ...state.store,
          agents:
            idx >= 0 ? existing.map((a) => (a.id === agent.id ? agent : a)) : [...existing, agent],
        },
      };
    });
  };

  const mutateAgentShare = async (
    agentId: string,
    payload: { action: "request" | "approve" | "reject" | "unshare"; reason?: string }
  ): Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }> => {
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        agent?: CustomAgentItem;
        error?: string;
      };
      if (!res.ok || !data.agent) {
        return { ok: false, error: data.error ?? `操作智能体分享状态失败 (${res.status})` };
      }
      upsertAgentInStore(data.agent);
      return { ok: true, agent: data.agent };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "操作智能体分享状态失败",
      };
    }
  };

  const upsertAgentChatSessionInStore = (session: AgentChatSession): void => {
    set((state) => {
      if (!state.store) return state;
      const existingList = state.store.agentChatSessions ?? [];
      const existing = existingList.find((s) => s.id === session.id);
      const mergedMessages =
        session.messages.length > 0 ? session.messages : (existing?.messages ?? []);
      const nextSession: AgentChatSession = { ...session, messages: mergedMessages };
      const filtered = existingList.filter((s) => s.id !== session.id);
      const nextSessions = [nextSession, ...filtered].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
      return {
        store: {
          ...state.store,
          agentChatSessions: nextSessions,
        },
      };
    });
  };

  return {
    draftsByAgentChat: {} as Record<string, ComposerValue>,
    activeAgentSessionByTarget: {} as Record<string, string>,
    streamingByAgentChat: {} as Record<string, StreamingDraftState>,
    errorByAgentChat: {} as Record<string, string | null>,

    setActiveAgentSession: (targetKey: string, sessionId: string) => {
      set((state) => ({
        activeAgentSessionByTarget: {
          ...state.activeAgentSessionByTarget,
          [targetKey]: sessionId,
        },
      }));
    },

    createAgentChatSession: async (
      workspaceId: string,
      targetKey: string,
      options?:
        | string
        | {
            title?: string;
            workingDirectory?: string | null;
            forceNew?: boolean;
          }
    ): Promise<AgentChatSession | null> => {
      const normalized = typeof options === "string" ? { title: options } : (options ?? {});
      try {
        const res = await fetch("/api/agent-chats/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId,
            targetKey,
            ...(normalized.title !== undefined ? { title: normalized.title } : {}),
            ...(normalized.workingDirectory !== undefined
              ? { workingDirectory: normalized.workingDirectory }
              : {}),
            ...(normalized.forceNew ? { forceNew: true } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          session?: AgentChatSession;
          error?: string;
        };
        if (!res.ok || !data.session) {
          set((state) => ({
            errorByAgentChat: {
              ...state.errorByAgentChat,
              [targetKey]: data.error ?? `新建会话失败 (${res.status})`,
            },
          }));
          return null;
        }
        const session = data.session;
        upsertAgentChatSessionInStore(session);
        set((state) => ({
          activeAgentSessionByTarget: {
            ...state.activeAgentSessionByTarget,
            [targetKey]: session.id,
          },
          errorByAgentChat: { ...state.errorByAgentChat, [targetKey]: null },
        }));
        return session;
      } catch (error) {
        set((state) => ({
          errorByAgentChat: {
            ...state.errorByAgentChat,
            [targetKey]: error instanceof Error ? error.message : "新建会话失败",
          },
        }));
        return null;
      }
    },

    updateAgentChatSessionWorkingDirectory: async (
      sessionId: string,
      targetKey: string,
      workingDirectory: string | null
    ): Promise<{ ok: boolean; session?: AgentChatSession; error?: string }> => {
      try {
        const res = await fetch(`/api/agent-chats/sessions/${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workingDirectory }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          session?: AgentChatSession;
          error?: string;
        };
        if (!res.ok || !data.session) {
          return { ok: false, error: data.error ?? `更新会话工作目录失败 (${res.status})` };
        }
        upsertAgentChatSessionInStore(data.session);
        set((state) => ({
          errorByAgentChat: { ...state.errorByAgentChat, [targetKey]: null },
        }));
        return { ok: true, session: data.session };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "更新会话工作目录失败",
        };
      }
    },

    createCustomAgent: async (input: {
      name: string;
      handle?: string;
      role?: string;
      systemPrompt?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
    }): Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }> => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return { ok: false, error: "当前无活跃工作区" };
      try {
        const response = await fetch("/api/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId, ...input }),
        });
        const data = (await response.json()) as { agent?: CustomAgentItem; error?: string };
        if (!response.ok || !data.agent) {
          return { ok: false, error: data.error ?? `创建智能体失败 (${response.status})` };
        }
        const created = data.agent;
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.agents ?? [];
          if (existing.some((a) => a.id === created.id)) return state;
          return {
            store: {
              ...state.store,
              agents: [...existing, created],
            },
          };
        });
        get().openAgentTab("custom", created.id);
        return { ok: true, agent: created };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "创建智能体失败",
        };
      }
    },

    updateCustomAgent: async (
      agentId: string,
      patch: {
        name?: string;
        role?: string;
        systemPrompt?: string;
        avatarTone?: CustomAgentItem["avatarTone"];
      }
    ): Promise<{ ok: boolean; agent?: CustomAgentItem; error?: string }> => {
      try {
        const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json().catch(() => ({}))) as {
          agent?: CustomAgentItem;
          error?: string;
        };
        if (!res.ok || !data.agent) {
          return { ok: false, error: data.error ?? `更新智能体失败 (${res.status})` };
        }
        upsertAgentInStore(data.agent);
        return { ok: true, agent: data.agent };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "更新智能体失败" };
      }
    },

    requestAgentShare: (agentId: string) => mutateAgentShare(agentId, { action: "request" }),

    reviewAgentShare: (agentId: string, decision: "approve" | "reject", reason?: string) =>
      mutateAgentShare(agentId, { action: decision, reason }),

    unshareAgent: (agentId: string) => mutateAgentShare(agentId, { action: "unshare" }),

    deleteCustomAgent: async (agentId: string): Promise<void> => {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: "DELETE",
      });
      if (!response.ok) return;
      get().closeTab(`agent:custom:${agentId}`);
      set((state) => {
        if (!state.store) return state;
        const nextMessages = { ...(state.store.agentChatMessagesByTarget ?? {}) };
        delete nextMessages[`custom:${agentId}`];
        return {
          store: {
            ...state.store,
            agents: (state.store.agents ?? []).filter((a) => a.id !== agentId),
            agentChatSessions: (state.store.agentChatSessions ?? []).filter(
              (s) => s.targetKey !== `custom:${agentId}`
            ),
            agentChatMessagesByTarget: nextMessages,
          },
        };
      });
    },

    sendAgentChatMessage: async (
      workspaceId: string,
      targetKey: string,
      content: string,
      attachmentFileIds?: string[],
      explicitSessionId?: string
    ): Promise<void> => {
      const trimmed = content.trim();
      const hasAttachments = Boolean(attachmentFileIds && attachmentFileIds.length > 0);
      if (!trimmed && !hasAttachments) return;

      const stateSnapshot = get();
      const targetSessions = (stateSnapshot.store?.agentChatSessions ?? [])
        .filter((s) => s.workspaceId === workspaceId && s.targetKey === targetKey)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      const activeId =
        explicitSessionId ??
        stateSnapshot.activeAgentSessionByTarget[targetKey] ??
        targetSessions[0]?.id;

      let streamKey = activeId || `pending:${targetKey}`;
      activeAgentChatAbortControllers.get(streamKey)?.abort();
      const controller = new AbortController();
      activeAgentChatAbortControllers.set(streamKey, controller);

      const prefScopeKey = `agent-chat:${targetKey}`;
      const noticeScopeKey = `agent-chat:${activeId || targetKey}`;
      const { executionPrefsByScope, enabledConnectorsByWorkspace, store } = stateSnapshot;
      const scopePrefs = executionPrefsByScope[prefScopeKey];
      const wsConnectors = new Set(
        enabledConnectorsByWorkspace[workspaceId] ?? getDefaultWorkspaceConnectorIds()
      );
      const effectiveConnectors = (
        scopePrefs?.enabledConnectorIds ?? getDefaultConnectorIdsForSurface("agent_chat")
      ).filter((id) => wsConnectors.has(id));
      const runtimeId = targetKey.startsWith("runtime:")
        ? targetKey.slice("runtime:".length)
        : null;
      const modelOverride = getExecutionModelOverride(
        scopePrefs,
        runtimeId,
        null,
        store?.runtimeMachines
      );

      set((state) => ({
        errorByAgentChat: { ...state.errorByAgentChat, [targetKey]: null },
        commandNoticeByScope: { ...state.commandNoticeByScope, [noticeScopeKey]: null },
        streamingByAgentChat: {
          ...state.streamingByAgentChat,
          [streamKey]: {
            agentName: "智能体",
            agentHandle: "agent",
            content: "",
            thinking: "",
            toolCalls: [],
          },
        },
      }));

      const clearStreaming = (): void => {
        set((state) => {
          const next = { ...state.streamingByAgentChat };
          delete next[streamKey];
          delete next[`pending:${targetKey}`];
          return { streamingByAgentChat: next };
        });
      };

      const appendMessage = (message: AgentChatMessageItem, sessionIdHint?: string): void => {
        set((state) => {
          if (!state.store) return state;
          const resolvedSessionId = sessionIdHint ?? message.sessionId ?? activeId;
          const sessions = state.store.agentChatSessions ?? [];
          const nextSessions = resolvedSessionId
            ? sessions
                .map((sess) => {
                  if (sess.id !== resolvedSessionId) return sess;
                  if (sess.messages.some((m) => m.id === message.id)) return sess;
                  return {
                    ...sess,
                    messages: [...sess.messages, message],
                    updatedAt: message.createdAt,
                  };
                })
                .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            : sessions;
          const existing = state.store.agentChatMessagesByTarget?.[targetKey] ?? [];
          const nextTargetMsgs = existing.some((m) => m.id === message.id)
            ? existing
            : [...existing, message];
          return {
            store: {
              ...state.store,
              agentChatSessions: nextSessions,
              agentChatMessagesByTarget: {
                ...(state.store.agentChatMessagesByTarget ?? {}),
                [targetKey]: nextTargetMsgs,
              },
            },
          };
        });
      };

      let resolvedSessionId = activeId;
      let handoffToRealtime = false;

      try {
        const response = await fetch("/api/agent-chats/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId,
            targetKey,
            sessionId: resolvedSessionId,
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
            // Keep default error
          }
          set((state) => ({
            errorByAgentChat: { ...state.errorByAgentChat, [targetKey]: errText },
          }));
          clearStreaming();
          return;
        }

        await consumeSseResponse(response.body, (event, parsed) => {
          const data = parsed as Record<string, unknown>;
          if (event === "session" && data.session) {
            const sess = data.session as AgentChatSession;
            resolvedSessionId = sess.id;
            upsertAgentChatSessionInStore(sess);
            set((state) => {
              const prevKey = streamKey;
              const nextStreaming = { ...state.streamingByAgentChat };
              if (prevKey !== sess.id && nextStreaming[prevKey]) {
                nextStreaming[sess.id] = nextStreaming[prevKey];
                delete nextStreaming[prevKey];
              }
              return {
                activeAgentSessionByTarget: {
                  ...state.activeAgentSessionByTarget,
                  [targetKey]: sess.id,
                },
                streamingByAgentChat: nextStreaming,
              };
            });
            if (streamKey !== sess.id) {
              if (activeAgentChatAbortControllers.get(streamKey) === controller) {
                activeAgentChatAbortControllers.delete(streamKey);
                activeAgentChatAbortControllers.set(sess.id, controller);
              }
              streamKey = sess.id;
            }
          } else if (event === "queued") {
            handoffToRealtime = true;
            if (activeAgentChatAbortControllers.get(streamKey) === controller) {
              activeAgentChatAbortControllers.delete(streamKey);
            }
            const nextKey = typeof data.sessionId === "string" ? data.sessionId : streamKey;
            set((state) => ({
              streamingByAgentChat: {
                ...state.streamingByAgentChat,
                [nextKey]: {
                  agentName: String(data.agentName ?? "智能体"),
                  agentHandle: String(data.agentHandle ?? "agent"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingByAgentChat[nextKey]?.content ?? "",
                  thinking: state.streamingByAgentChat[nextKey]?.thinking ?? "",
                  toolCalls: state.streamingByAgentChat[nextKey]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "user_message" && data.message) {
            appendMessage(
              data.message as AgentChatMessageItem,
              typeof data.sessionId === "string" ? data.sessionId : resolvedSessionId
            );
          } else if (event === "stream_start") {
            set((state) => ({
              streamingByAgentChat: {
                ...state.streamingByAgentChat,
                [streamKey]: {
                  agentName: String(data.agentName ?? "智能体"),
                  agentHandle: String(data.agentHandle ?? "agent"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingByAgentChat[streamKey]?.content ?? "",
                  thinking: state.streamingByAgentChat[streamKey]?.thinking ?? "",
                  toolCalls: state.streamingByAgentChat[streamKey]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "delta" && typeof data.text === "string") {
            const deltaText = data.text;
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
                    content: current.content + deltaText,
                    toolCalls: deltaText.trim()
                      ? sealOpenThinkingInTrace(current.toolCalls)
                      : current.toolCalls,
                  },
                },
              };
            });
          } else if (event === "thinking" && typeof data.text === "string") {
            const thinkingText = data.text;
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
                    thinking: (current.thinking ?? "") + thinkingText,
                    toolCalls: appendThinkingToTrace(current.toolCalls, thinkingText),
                  },
                },
              };
            });
          } else if (event === "tool" && data.trace) {
            const trace = data.trace as ToolCallTrace;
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
                    toolCalls: upsertToolCallTrace(current.toolCalls, trace),
                  },
                },
              };
            });
          } else if (event === "assistant_message" && data.message) {
            appendMessage(
              data.message as AgentChatMessageItem,
              typeof data.sessionId === "string" ? data.sessionId : resolvedSessionId
            );
          } else if (event === "error" && typeof data.message === "string") {
            set((state) => ({
              errorByAgentChat: {
                ...state.errorByAgentChat,
                [targetKey]: data.message as string,
              },
            }));
          } else if (event === "done" && data.contextUsage) {
            const usageScopeKey = `agent-chat:${resolvedSessionId || targetKey}`;
            set((state) => ({
              contextUsageByScope: {
                ...state.contextUsageByScope,
                [usageScopeKey]: data.contextUsage as ContextUsageSnapshot | null,
                [prefScopeKey]: data.contextUsage as ContextUsageSnapshot | null,
              },
            }));
          }
        });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          set((state) => ({
            errorByAgentChat: {
              ...state.errorByAgentChat,
              [targetKey]: error instanceof Error ? error.message : "发送消息失败",
            },
          }));
        }
      } finally {
        if (activeAgentChatAbortControllers.get(streamKey) === controller) {
          activeAgentChatAbortControllers.delete(streamKey);
        }
        if (!handoffToRealtime) {
          clearStreaming();
        }
      }
    },

    abortAgentChatStreaming: (workspaceId: string, targetKey: string, sessionId?: string) => {
      const resolvedSessionId =
        sessionId ?? get().activeAgentSessionByTarget[targetKey] ?? undefined;
      const streamKey = resolvedSessionId ?? `pending:${targetKey}`;
      const controller =
        activeAgentChatAbortControllers.get(streamKey) ??
        activeAgentChatAbortControllers.get(`pending:${targetKey}`);
      if (controller) {
        controller.abort();
        activeAgentChatAbortControllers.delete(streamKey);
        activeAgentChatAbortControllers.delete(`pending:${targetKey}`);
      }
      const abortTarget = resolvedSessionId ?? targetKey;
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `agent-chat:${workspaceId}:${abortTarget}` }),
      });
      set((state) => {
        const next = { ...state.streamingByAgentChat };
        delete next[streamKey];
        delete next[`pending:${targetKey}`];
        return { streamingByAgentChat: next };
      });
    },

    deleteAgentChatSession: async (targetKey: string, sessionId: string): Promise<boolean> => {
      try {
        const response = await fetch(`/api/agent-chats/sessions/${encodeURIComponent(sessionId)}`, {
          method: "DELETE",
        });
        if (!response.ok) return false;
        pruneAgentChatSessionFromStore(set, targetKey, sessionId);
        return true;
      } catch {
        return false;
      }
    },

    resetAgentChat: async (
      workspaceId: string,
      targetKey: string,
      sessionId?: string
    ): Promise<void> => {
      const resolvedSessionId =
        sessionId ?? get().activeAgentSessionByTarget[targetKey] ?? undefined;
      const response = await fetch("/api/agent-chats/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, targetKey, sessionId: resolvedSessionId }),
      });
      if (!response.ok) return;
      set((state) => {
        if (!state.store) return state;
        const sessions = state.store.agentChatSessions ?? [];
        const nextSessions = resolvedSessionId
          ? sessions.map((s) =>
              s.id === resolvedSessionId ? { ...s, title: "新对话", messages: [] } : s
            )
          : sessions.filter((s) => s.targetKey !== targetKey);
        return {
          store: {
            ...state.store,
            agentChatSessions: nextSessions,
            agentChatMessagesByTarget: {
              ...(state.store.agentChatMessagesByTarget ?? {}),
              [targetKey]: [],
            },
          },
          errorByAgentChat: { ...state.errorByAgentChat, [targetKey]: null },
        };
      });
    },

    setAgentChatDraft: (targetKey: string, value: ComposerValue) =>
      set((state) => ({
        draftsByAgentChat: { ...state.draftsByAgentChat, [targetKey]: value },
      })),
  };
}
