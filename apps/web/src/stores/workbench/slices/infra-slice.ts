import type {
  AuthUser,
  CreateModelProviderInput,
  DecisionTestResult,
  DiscoverProviderModelsInput,
  DiscoverProviderModelsResult,
  ModelProviderItem,
  ProviderTestResult,
  TestDraftProviderInput,
  TestWorkspaceDecisionConfigInput,
  UpdateModelProviderInput,
  UpdateWorkspaceDecisionConfigInput,
  WorkspaceDecisionConfigItem,
  WorkspaceFileItem,
} from "@kova/protocol";
import type {
  LocalStoreData,
  PiRuntimeInfo,
  Room,
  RuntimeMachineItem,
  RuntimeTokenItem,
  WorkbenchStateResponse,
  Workspace,
} from "@/types/workbench";
import { closeActiveEventSource, setRealtimeConnectedOnce } from "../sse-client";
import { buildInitialTabs, type WorkbenchGet, type WorkbenchSet } from "../types";

export function createInfraSlice(set: WorkbenchSet, get: WorkbenchGet) {
  return {
    currentUser: null as AuthUser | null,
    authRequired: false,
    hasAnyRegisteredUser: true,
    store: null as LocalStoreData | null,
    piInfo: null as PiRuntimeInfo | null,
    loading: true,
    loadError: null as string | null,

    fetchState: async (resetTabs = false): Promise<void> => {
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (response.status === 401) {
          let hasUsers = true;
          try {
            const meRes = await fetch("/api/auth/me", { cache: "no-store" });
            const meData = (await meRes.json()) as { hasAnyRegisteredUser?: boolean };
            hasUsers = meData.hasAnyRegisteredUser ?? true;
          } catch {
            // Keep default true
          }
          set({
            currentUser: null,
            authRequired: true,
            hasAnyRegisteredUser: hasUsers,
            store: null,
            piInfo: null,
            loadError: null,
            loading: false,
          });
          return;
        }
        if (!response.ok) {
          throw new Error(`加载工作台数据失败 (${response.status})`);
        }
        const payload = (await response.json()) as WorkbenchStateResponse;
        const prev = get();

        const defaultWsId = payload.store.workspaces[0]?.id ?? "";
        const nextWorkspaceId =
          !resetTabs &&
          prev.activeWorkspaceId &&
          payload.store.workspaces.some((w) => w.id === prev.activeWorkspaceId)
            ? prev.activeWorkspaceId
            : defaultWsId;

        const wsRooms = payload.store.rooms.filter((r) => r.workspaceId === nextWorkspaceId);
        const validRoomIds = new Set(wsRooms.map((r) => r.id));
        const defaultRoomId = wsRooms[0]?.id ?? "";

        const nextRoomId =
          !resetTabs && prev.lastActiveRoomId && validRoomIds.has(prev.lastActiveRoomId)
            ? prev.lastActiveRoomId
            : defaultRoomId;

        const existingTabs = resetTabs
          ? []
          : prev.tabs.filter(
              (t) => t.id !== "recent" && (t.kind !== "room" || validRoomIds.has(t.roomId))
            );
        const shouldInitTabs = resetTabs || existingTabs.length === 0;
        const initTabs = buildInitialTabs();
        const initTabId = initTabs[0]?.id ?? "kova";
        const nextActiveTabId = shouldInitTabs
          ? initTabId
          : existingTabs.some((t) => t.id === prev.activeTabId)
            ? prev.activeTabId
            : (existingTabs[0]?.id ?? initTabId);

        set({
          currentUser: payload.user,
          authRequired: false,
          hasAnyRegisteredUser: true,
          store: payload.store,
          piInfo: payload.pi,
          activeWorkspaceId: nextWorkspaceId,
          lastActiveRoomId: nextRoomId,
          tabs: shouldInitTabs ? initTabs : existingTabs,
          activeTabId: nextActiveTabId,
          tabHistory: shouldInitTabs
            ? initTabId
              ? [initTabId]
              : []
            : prev.tabHistory.length > 0
              ? prev.tabHistory
              : initTabId
                ? [initTabId]
                : [],
          historyIndex: shouldInitTabs ? 0 : prev.historyIndex,
          loadError: null,
          loading: false,
        });
      } catch (error) {
        set({
          loadError: error instanceof Error ? error.message : "加载工作台失败",
          loading: false,
        });
      }
    },

    logout: async (): Promise<void> => {
      closeActiveEventSource();
      setRealtimeConnectedOnce(false);
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      set({
        currentUser: null,
        authRequired: true,
        store: null,
        piInfo: null,
        realtimeConnected: false,
        activeWorkspaceId: "",
        lastActiveRoomId: "",
        tabs: [],
        activeTabId: "",
        tabHistory: [],
        historyIndex: 0,
        streamingByRoom: {},
        streamingByRoomThread: {},
        streamingByTaskSession: {},
        streamingBySecretary: {},
        errorByRoom: {},
        errorByRoomThread: {},
        errorByTaskSession: {},
        errorBySecretary: {},
        loadError: null,
        loading: false,
      });
    },

    createWorkspace: async (input: { name: string; keyPrefix?: string }): Promise<void> => {
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { workspace: Workspace; defaultRoom: Room };
      await get().fetchState(false);
      const nextTabs = buildInitialTabs();
      set({
        activeWorkspaceId: data.workspace.id,
        lastActiveRoomId: data.defaultRoom.id,
        tabs: nextTabs,
        activeTabId: nextTabs[0].id,
        tabHistory: [nextTabs[0].id],
        historyIndex: 0,
      });
    },

    createRoom: async (input: {
      name: string;
      description?: string;
      memberUserIds?: string[];
    }): Promise<void> => {
      const { activeWorkspaceId } = get();
      if (!activeWorkspaceId) return;
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: activeWorkspaceId, ...input }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { room: Room };
      set((state) => {
        if (!state.store) return state;
        const exists = state.store.rooms.some((r) => r.id === data.room.id);
        return {
          store: {
            ...state.store,
            rooms: exists
              ? state.store.rooms.map((r) => (r.id === data.room.id ? data.room : r))
              : [...state.store.rooms, data.room],
            messagesByRoom: {
              ...state.store.messagesByRoom,
              [data.room.id]: state.store.messagesByRoom[data.room.id] ?? [],
            },
          },
        };
      });
      get().openRoomTab(data.room.id);
    },

    refreshFiles: async (workspaceId?: string): Promise<void> => {
      const wsId = workspaceId || get().activeWorkspaceId;
      if (!wsId) return;
      try {
        const res = await fetch(`/api/files?workspaceId=${encodeURIComponent(wsId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { files?: WorkspaceFileItem[] };
        const incoming = data.files ?? [];
        set((state) => {
          if (!state.store) return state;
          const others = (state.store.files ?? []).filter((f) => f.workspaceId !== wsId);
          return {
            store: {
              ...state.store,
              files: [...incoming, ...others],
            },
          };
        });
      } catch {
        // Keep existing list on transient error
      }
    },

    deleteWorkspaceFile: async (fileId: string): Promise<void> => {
      const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
      });
      if (!res.ok) return;
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            files: (state.store.files ?? []).filter((f) => f.id !== fileId),
          },
        };
      });
    },

    refreshRuntimes: async (): Promise<void> => {
      try {
        const response = await fetch("/api/runtimes", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as {
          machines: RuntimeMachineItem[];
          tokens: RuntimeTokenItem[];
        };
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              runtimeMachines: data.machines,
              runtimeTokens: data.tokens,
            },
          };
        });
      } catch {
        // Ignore transient refresh failure
      }
    },

    createRuntimeToken: async (
      name?: string
    ): Promise<{ rawToken: string; token: RuntimeTokenItem } | null> => {
      const workspaceId = get().activeWorkspaceId || get().store?.workspaces[0]?.id;
      if (!workspaceId) return null;
      const response = await fetch("/api/runtimes/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, name }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { rawToken: string; token: RuntimeTokenItem };
      await get().refreshRuntimes();
      return data;
    },

    revokeRuntimeToken: async (tokenId: string): Promise<void> => {
      const response = await fetch(`/api/runtimes/tokens/${encodeURIComponent(tokenId)}`, {
        method: "DELETE",
      });
      if (response.ok) {
        await get().refreshRuntimes();
      }
    },

    deleteRuntimeMachine: async (machineId: string): Promise<void> => {
      const response = await fetch(`/api/runtimes/machines/${encodeURIComponent(machineId)}`, {
        method: "DELETE",
      });
      if (response.ok) {
        await get().refreshRuntimes();
      }
    },

    wakeCloudSandbox: async (workspaceId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch("/api/sandboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "ensure", workspaceId }),
        });
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        await get().refreshRuntimes();
        if (!response.ok) {
          return { ok: false, error: data.error ?? `拉起沙箱失败 (${response.status})` };
        }
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "拉起沙箱失败",
        };
      }
    },

    stopCloudSandbox: async (workspaceId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch("/api/sandboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "stop", workspaceId }),
        });
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        await get().refreshRuntimes();
        if (!response.ok) {
          return { ok: false, error: data.error ?? `释放沙箱失败 (${response.status})` };
        }
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "释放沙箱失败",
        };
      }
    },

    refreshProviders: async (): Promise<void> => {
      try {
        const response = await fetch("/api/providers", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as {
          providers?: ModelProviderItem[];
          pi?: PiRuntimeInfo;
        };
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              modelProviders: data.providers ?? state.store.modelProviders,
            },
            piInfo: data.pi ?? state.piInfo,
          };
        });
      } catch {
        // Non-fatal refresh error
      }
    },

    createModelProvider: async (
      input: CreateModelProviderInput
    ): Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }> => {
      try {
        const response = await fetch("/api/providers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as {
          provider?: ModelProviderItem;
          pi?: PiRuntimeInfo;
          error?: string;
        };
        if (!response.ok || !data.provider) {
          return { ok: false, error: data.error ?? "添加模型服务商失败" };
        }
        await get().refreshProviders();
        return { ok: true, provider: data.provider };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "添加模型服务商失败",
        };
      }
    },

    updateModelProvider: async (
      providerId: string,
      input: UpdateModelProviderInput
    ): Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }> => {
      try {
        const response = await fetch(`/api/providers/${providerId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as {
          provider?: ModelProviderItem;
          error?: string;
        };
        if (!response.ok || !data.provider) {
          return { ok: false, error: data.error ?? "更新模型服务商失败" };
        }
        await get().refreshProviders();
        return { ok: true, provider: data.provider };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "更新模型服务商失败",
        };
      }
    },

    deleteModelProvider: async (providerId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(`/api/providers/${providerId}`, {
          method: "DELETE",
        });
        const data = (await response.json()) as { ok?: boolean; error?: string };
        if (!response.ok) {
          return { ok: false, error: data.error ?? "删除模型服务商失败" };
        }
        await get().refreshProviders();
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "删除模型服务商失败",
        };
      }
    },

    testModelProvider: async (
      providerId: string,
      modelId?: string,
      options?: { deepCheck?: boolean }
    ): Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }> => {
      try {
        const response = await fetch(`/api/providers/${providerId}/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(modelId ? { modelId } : {}),
            ...(options?.deepCheck ? { deepCheck: true } : {}),
          }),
        });
        const data = (await response.json()) as {
          result?: ProviderTestResult;
          provider?: ModelProviderItem;
          error?: string;
        };
        if (!response.ok || !data.result) {
          return { ok: false, error: data.error ?? "测试连接失败" };
        }
        await get().refreshProviders();
        return {
          ok: data.result.ok,
          result: data.result,
          error: data.result.ok ? undefined : data.result.message,
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "测试连接失败",
        };
      }
    },

    testDraftModelProvider: async (
      input: TestDraftProviderInput
    ): Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }> => {
      try {
        const response = await fetch("/api/providers/test-draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as {
          result?: ProviderTestResult;
          error?: string;
        };
        if (!response.ok || !data.result) {
          return { ok: false, error: data.error ?? "测试连接失败" };
        }
        return {
          ok: data.result.ok,
          result: data.result,
          error: data.result.ok ? undefined : data.result.message,
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "测试连接失败",
        };
      }
    },

    discoverProviderModels: async (
      input: DiscoverProviderModelsInput
    ): Promise<DiscoverProviderModelsResult> => {
      try {
        const response = await fetch("/api/providers/discover-models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as DiscoverProviderModelsResult & { error?: string };
        if (!response.ok) {
          return {
            ok: false,
            models: [],
            error: data.error ?? "拉取模型列表失败",
          };
        }
        return {
          ok: Boolean(data.ok),
          models: Array.isArray(data.models) ? data.models : [],
          sourceUrl: data.sourceUrl,
          message: data.message,
          error: data.error,
        };
      } catch (error) {
        return {
          ok: false,
          models: [],
          error: error instanceof Error ? error.message : "拉取模型列表失败",
        };
      }
    },

    refreshDecisionConfig: async (workspaceId?: string): Promise<void> => {
      const wsId = workspaceId || get().activeWorkspaceId;
      if (!wsId) return;
      try {
        const res = await fetch(
          `/api/providers/decision-model?workspaceId=${encodeURIComponent(wsId)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { config?: WorkspaceDecisionConfigItem };
        if (!data.config) return;
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              decisionConfigByWorkspace: {
                ...(state.store.decisionConfigByWorkspace ?? {}),
                [wsId]: data.config!,
              },
            },
          };
        });
      } catch {
        // Keep existing state on transient error
      }
    },

    updateDecisionConfig: async (
      input: UpdateWorkspaceDecisionConfigInput
    ): Promise<{ ok: boolean; error?: string; config?: WorkspaceDecisionConfigItem }> => {
      try {
        const res = await fetch("/api/providers/decision-model", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await res.json()) as {
          config?: WorkspaceDecisionConfigItem;
          error?: string;
        };
        if (!res.ok || !data.config) {
          return { ok: false, error: data.error ?? "保存决策模型配置失败" };
        }
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              decisionConfigByWorkspace: {
                ...(state.store.decisionConfigByWorkspace ?? {}),
                [data.config!.workspaceId]: data.config!,
              },
            },
          };
        });
        return { ok: true, config: data.config };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "保存决策模型配置失败",
        };
      }
    },

    testDecisionConfig: async (
      input: TestWorkspaceDecisionConfigInput
    ): Promise<{ ok: boolean; result?: DecisionTestResult; error?: string }> => {
      try {
        const res = await fetch("/api/providers/decision-model/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await res.json()) as { result?: DecisionTestResult; error?: string };
        if (!res.ok || !data.result) {
          return { ok: false, error: data.error ?? "测试决策模型失败" };
        }
        return {
          ok: data.result.ok,
          result: data.result,
          error: data.result.ok ? undefined : data.result.message,
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "测试决策模型失败",
        };
      }
    },
  };
}
