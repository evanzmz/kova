import type { ComposerValue } from "@/components/ui/composer";
import { getExecutionModelOverride } from "@/lib/execution-preferences";
import {
  getDefaultConnectorIdsForSurface,
  getDefaultWorkspaceConnectorIds,
  type ContextUsageSnapshot,
} from "@kova/protocol";
import type { AgentChatMessageItem, CustomAgentItem, ToolCallTrace } from "@/types/workbench";
import {
  activeAgentChatAbortControllers,
  consumeSseResponse,
  upsertToolCallTrace,
} from "../sse-client";
import type { StreamingDraftState, WorkbenchGet, WorkbenchSet } from "../types";

export function createAgentChatSlice(set: WorkbenchSet, get: WorkbenchGet) {
  return {
    draftsByAgentChat: {} as Record<string, ComposerValue>,
    streamingByAgentChat: {} as Record<string, StreamingDraftState>,
    errorByAgentChat: {} as Record<string, string | null>,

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
            agentChatMessagesByTarget: nextMessages,
          },
        };
      });
    },

    sendAgentChatMessage: async (
      workspaceId: string,
      targetKey: string,
      content: string,
      attachmentFileIds?: string[]
    ): Promise<void> => {
      const trimmed = content.trim();
      const hasAttachments = Boolean(attachmentFileIds && attachmentFileIds.length > 0);
      if (!trimmed && !hasAttachments) return;

      activeAgentChatAbortControllers.get(targetKey)?.abort();
      const controller = new AbortController();
      activeAgentChatAbortControllers.set(targetKey, controller);

      const scopeKey = `agent-chat:${targetKey}`;
      const { executionPrefsByScope, enabledConnectorsByWorkspace, store } = get();
      const scopePrefs = executionPrefsByScope[scopeKey];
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
        commandNoticeByScope: { ...state.commandNoticeByScope, [scopeKey]: null },
        streamingByAgentChat: {
          ...state.streamingByAgentChat,
          [targetKey]: {
            agentName: "智能体",
            agentHandle: "agent",
            content: "",
            toolCalls: [],
          },
        },
      }));

      const clearStreaming = (): void => {
        set((state) => {
          const next = { ...state.streamingByAgentChat };
          delete next[targetKey];
          return { streamingByAgentChat: next };
        });
      };

      const appendMessage = (message: AgentChatMessageItem): void => {
        set((state) => {
          if (!state.store) return state;
          const existing = state.store.agentChatMessagesByTarget?.[targetKey] ?? [];
          if (existing.some((m) => m.id === message.id)) return state;
          return {
            store: {
              ...state.store,
              agentChatMessagesByTarget: {
                ...(state.store.agentChatMessagesByTarget ?? {}),
                [targetKey]: [...existing, message],
              },
            },
          };
        });
      };

      let handoffToRealtime = false;

      try {
        const response = await fetch("/api/agent-chats/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId,
            targetKey,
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
          if (event === "queued") {
            handoffToRealtime = true;
            if (activeAgentChatAbortControllers.get(targetKey) === controller) {
              activeAgentChatAbortControllers.delete(targetKey);
            }
            set((state) => ({
              streamingByAgentChat: {
                ...state.streamingByAgentChat,
                [targetKey]: {
                  agentName: String(data.agentName ?? "智能体"),
                  agentHandle: String(data.agentHandle ?? "agent"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingByAgentChat[targetKey]?.content ?? "",
                  toolCalls: state.streamingByAgentChat[targetKey]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "user_message" && data.message) {
            appendMessage(data.message as AgentChatMessageItem);
          } else if (event === "stream_start") {
            set((state) => ({
              streamingByAgentChat: {
                ...state.streamingByAgentChat,
                [targetKey]: {
                  agentName: String(data.agentName ?? "智能体"),
                  agentHandle: String(data.agentHandle ?? "agent"),
                  modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
                  content: state.streamingByAgentChat[targetKey]?.content ?? "",
                  toolCalls: state.streamingByAgentChat[targetKey]?.toolCalls ?? [],
                },
              },
            }));
          } else if (event === "delta" && typeof data.text === "string") {
            const deltaText = data.text;
            set((state) => {
              const current = state.streamingByAgentChat[targetKey] ?? {
                agentName: "智能体",
                agentHandle: "agent",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByAgentChat: {
                  ...state.streamingByAgentChat,
                  [targetKey]: { ...current, content: current.content + deltaText },
                },
              };
            });
          } else if (event === "tool" && data.trace) {
            const trace = data.trace as ToolCallTrace;
            set((state) => {
              const current = state.streamingByAgentChat[targetKey] ?? {
                agentName: "智能体",
                agentHandle: "agent",
                content: "",
                toolCalls: [],
              };
              return {
                streamingByAgentChat: {
                  ...state.streamingByAgentChat,
                  [targetKey]: {
                    ...current,
                    toolCalls: upsertToolCallTrace(current.toolCalls, trace),
                  },
                },
              };
            });
          } else if (event === "assistant_message" && data.message) {
            appendMessage(data.message as AgentChatMessageItem);
          } else if (event === "error" && typeof data.message === "string") {
            set((state) => ({
              errorByAgentChat: {
                ...state.errorByAgentChat,
                [targetKey]: data.message as string,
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
            errorByAgentChat: {
              ...state.errorByAgentChat,
              [targetKey]: error instanceof Error ? error.message : "发送消息失败",
            },
          }));
        }
      } finally {
        if (activeAgentChatAbortControllers.get(targetKey) === controller) {
          activeAgentChatAbortControllers.delete(targetKey);
        }
        if (!handoffToRealtime) {
          clearStreaming();
        }
      }
    },

    abortAgentChatStreaming: (workspaceId: string, targetKey: string) => {
      const controller = activeAgentChatAbortControllers.get(targetKey);
      if (controller) {
        controller.abort();
        activeAgentChatAbortControllers.delete(targetKey);
      }
      void fetch("/api/runs/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopeKey: `agent-chat:${workspaceId}:${targetKey}` }),
      });
      set((state) => {
        const next = { ...state.streamingByAgentChat };
        delete next[targetKey];
        return { streamingByAgentChat: next };
      });
    },

    resetAgentChat: async (workspaceId: string, targetKey: string): Promise<void> => {
      const response = await fetch("/api/agent-chats/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, targetKey }),
      });
      if (!response.ok) return;
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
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
