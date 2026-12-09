import {
  getDefaultWorkspaceConnectorIds,
  type AuthUser,
  type CreateModelProviderInput,
  type DecisionTestResult,
  type DiscoverProviderModelsInput,
  type DiscoverProviderModelsResult,
  type ModelProviderItem,
  type ProviderTestResult,
  type RuntimeVisibility,
  type TestDraftProviderInput,
  type TestWorkspaceDecisionConfigInput,
  type UpdateModelProviderInput,
  type UpdateUserProfileInput,
  type UpdateWorkspaceDecisionConfigInput,
  type WorkspaceDecisionConfigItem,
  type WorkspaceFileItem,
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
import { isRoomActivelyViewed } from "@/lib/browser-notifications";
import { doesMessageMentionUser } from "@/lib/room-mentions";
import { notifyIncomingRoomMessage } from "@/lib/room-toast";
import { closeActiveEventSource, setRealtimeConnectedOnce } from "../sse-client";
import { buildInitialTabs, type WorkbenchGet, type WorkbenchSet } from "../types";

export function createInfraSlice(set: WorkbenchSet, get: WorkbenchGet) {
  return {
    currentUser: null as AuthUser | null,
    persistedUserId: null as string | null,
    authRequired: false,
    hasAnyRegisteredUser: true,
    store: null as LocalStoreData | null,
    piInfo: null as PiRuntimeInfo | null,
    loading: true,
    loadError: null as string | null,

    fetchState: async (resetTabs = false): Promise<void> => {
      try {
        let response = await fetch("/api/state", { cache: "no-store" });
        if (response.status === 401) {
          const refreshRes = await fetch("/api/auth/refresh", { method: "POST" }).catch(() => null);
          if (refreshRes?.ok) {
            response = await fetch("/api/state", { cache: "no-store" });
          }
        }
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
        const isSameUser = !prev.persistedUserId || prev.persistedUserId === payload.user.id;
        const effectiveReset = resetTabs || !isSameUser;

        const defaultWsId = payload.store.workspaces[0]?.id ?? "";
        const nextWorkspaceId =
          !effectiveReset &&
          prev.activeWorkspaceId &&
          payload.store.workspaces.some((w) => w.id === prev.activeWorkspaceId)
            ? prev.activeWorkspaceId
            : defaultWsId;

        const wsRooms = payload.store.rooms.filter((r) => r.workspaceId === nextWorkspaceId);
        const validRoomIds = new Set(wsRooms.map((r) => r.id));
        const validTaskIds = new Set(
          payload.store.tasks.filter((t) => t.workspaceId === nextWorkspaceId).map((t) => t.id)
        );
        const defaultRoomId = wsRooms[0]?.id ?? "";

        const nextRoomId =
          !effectiveReset && prev.lastActiveRoomId && validRoomIds.has(prev.lastActiveRoomId)
            ? prev.lastActiveRoomId
            : defaultRoomId;

        const existingTabs = effectiveReset
          ? []
          : prev.tabs.filter((t) => {
              if (t.id === "recent") return false;
              if (t.kind === "room" || t.kind === "room-thread") {
                return validRoomIds.has(t.roomId);
              }
              if (t.kind === "task" || t.kind === "task-session") {
                return validTaskIds.has(t.taskId);
              }
              return true;
            });
        const shouldInitTabs = effectiveReset || existingTabs.length === 0;
        const initTabs = buildInitialTabs();
        const initTabId = initTabs[0]?.id ?? "kova";
        const nextActiveTabId = shouldInitTabs
          ? initTabId
          : existingTabs.some((t) => t.id === prev.activeTabId)
            ? prev.activeTabId
            : (existingTabs[0]?.id ?? initTabId);
        const validTabIds = new Set(existingTabs.map((t) => t.id));
        const sanitizedHistory = prev.tabHistory.filter((id) => validTabIds.has(id));
        const nextTabHistory = shouldInitTabs
          ? initTabId
            ? [initTabId]
            : []
          : sanitizedHistory.length > 0
            ? sanitizedHistory
            : nextActiveTabId
              ? [nextActiveTabId]
              : [];
        const nextHistoryIndex = shouldInitTabs
          ? 0
          : Math.min(Math.max(prev.historyIndex, 0), Math.max(nextTabHistory.length - 1, 0));

        const mergedStore = resetTabs
          ? payload.store
          : {
              ...payload.store,
              teamTasksByThread: {
                ...(prev.store?.teamTasksByThread ?? {}),
                ...(payload.store.teamTasksByThread ?? {}),
              },
              threadMessagesByThread: {
                ...(prev.store?.threadMessagesByThread ?? {}),
                ...(payload.store.threadMessagesByThread ?? {}),
              },
            };

        const hydratedConnectors: Record<string, string[]> = {
          ...prev.enabledConnectorsByWorkspace,
        };
        for (const ws of payload.store.workspaces) {
          if (Array.isArray(ws.enabledConnectorIds)) {
            hydratedConnectors[ws.id] = ws.enabledConnectorIds;
          } else if (!hydratedConnectors[ws.id]) {
            hydratedConnectors[ws.id] = getDefaultWorkspaceConnectorIds();
          }
        }

        const prevStore = prev.store;
        const resolvedActiveTabId = shouldInitTabs ? initTabId : nextActiveTabId;
        const mergedReadAtMap: Record<string, string> = {
          ...(payload.store.roomReadAtByRoom ?? {}),
        };
        if (prevStore?.roomReadAtByRoom) {
          for (const [rid, iso] of Object.entries(prevStore.roomReadAtByRoom)) {
            const existing = mergedReadAtMap[rid];
            if (!existing || new Date(iso).getTime() > new Date(existing).getTime()) {
              mergedReadAtMap[rid] = iso;
            }
          }
        }
        const hydratedStore = {
          ...mergedStore,
          roomReadAtByRoom: mergedReadAtMap,
        };

        set({
          currentUser: payload.user,
          persistedUserId: payload.user.id,
          authRequired: false,
          hasAnyRegisteredUser: true,
          store: hydratedStore,
          piInfo: payload.pi,
          enabledConnectorsByWorkspace: hydratedConnectors,
          activeWorkspaceId: nextWorkspaceId,
          lastActiveRoomId: nextRoomId,
          tabs: shouldInitTabs ? initTabs : existingTabs,
          activeTabId: nextActiveTabId,
          tabHistory: nextTabHistory,
          historyIndex: nextHistoryIndex,
          loadError: null,
          loading: false,
        });

        // Catch-up notifications for unread incoming messages fetched after a reconnect or membership sync
        if (prevStore && !effectiveReset && payload.user) {
          const nowMs = Date.now();
          const wsNamesById = new Map(payload.store.workspaces.map((w) => [w.id, w.name]));
          for (const room of payload.store.rooms) {
            if (isRoomActivelyViewed(resolvedActiveTabId, room.id)) continue;
            const prevIds = new Set((prevStore.messagesByRoom[room.id] ?? []).map((m) => m.id));
            const nextList = payload.store.messagesByRoom[room.id] ?? [];
            const lastReadIso = mergedReadAtMap[room.id];
            const lastReadMs = lastReadIso ? new Date(lastReadIso).getTime() : 0;
            const isLoneInitialWelcome =
              lastReadMs === 0 &&
              nextList.length === 1 &&
              nextList[0].senderKind === "agent" &&
              Math.abs(
                new Date(nextList[0].createdAt).getTime() - new Date(room.createdAt).getTime()
              ) < 5_000;
            if (isLoneInitialWelcome) continue;

            const missedUnread = nextList.filter((msg) => {
              if (prevIds.has(msg.id)) return false;
              if (msg.senderId === payload.user.id) return false;
              const msgMs = new Date(msg.createdAt).getTime();
              if (lastReadMs > 0 && msgMs <= lastReadMs) return false;
              return nowMs - msgMs < 10 * 60 * 1000;
            });
            if (missedUnread.length === 0) continue;

            const latestMissed = missedUnread[missedUnread.length - 1];
            const anyMentioned = missedUnread.some((m) => doesMessageMentionUser(m, payload.user));
            notifyIncomingRoomMessage({
              roomId: room.id,
              roomName: room.name,
              workspaceName:
                room.workspaceId !== nextWorkspaceId
                  ? wsNamesById.get(room.workspaceId)
                  : undefined,
              message: latestMissed,
              isMentioned: anyMentioned,
              onOpenRoom: (roomId) => get().openRoomTab(roomId),
            });
          }
        }
      } catch (error) {
        set({
          loadError: error instanceof Error ? error.message : "加载工作台失败",
          loading: false,
        });
      }
    },

    updateProfile: async (
      input: UpdateUserProfileInput
    ): Promise<{ ok: boolean; user?: AuthUser; error?: string }> => {
      try {
        const response = await fetch("/api/auth/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json().catch(() => ({}))) as {
          user?: AuthUser;
          error?: string;
        };
        if (!response.ok || !data.user) {
          return { ok: false, error: data.error ?? `更新个人资料失败 (${response.status})` };
        }
        const updatedUser = data.user;
        set((state) => {
          if (!state.store) {
            return { currentUser: updatedUser };
          }
          const nextMembersByWorkspace = state.store.membersByWorkspace
            ? Object.fromEntries(
                Object.entries(state.store.membersByWorkspace).map(([wsId, members]) => [
                  wsId,
                  members.map((member) =>
                    member.userId === updatedUser.id
                      ? {
                          ...member,
                          name: updatedUser.name,
                          avatarText: updatedUser.avatarText,
                          avatarTone: updatedUser.avatarTone,
                          avatar: updatedUser.avatar ?? null,
                        }
                      : member
                  ),
                ])
              )
            : state.store.membersByWorkspace;

          const nextRooms = state.store.rooms.map((room) => {
            const hasUser = room.members.some(
              (member) => member.kind === "human" && member.id === updatedUser.id
            );
            if (!hasUser) return room;
            return {
              ...room,
              members: room.members.map((member) =>
                member.kind === "human" && member.id === updatedUser.id
                  ? {
                      ...member,
                      name: updatedUser.name,
                      avatarText: updatedUser.avatarText,
                      avatarTone: updatedUser.avatarTone,
                      avatar: updatedUser.avatar ?? null,
                    }
                  : member
              ),
            };
          });

          return {
            currentUser: updatedUser,
            store: {
              ...state.store,
              rooms: nextRooms,
              membersByWorkspace: nextMembersByWorkspace,
            },
          };
        });
        return { ok: true, user: updatedUser };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "更新个人资料失败",
        };
      }
    },

    logout: async (): Promise<void> => {
      closeActiveEventSource();
      setRealtimeConnectedOnce(false);
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      set({
        currentUser: null,
        persistedUserId: null,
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

    updateWorkspace: async (
      workspaceId: string,
      patch: { name?: string; keyPrefix?: string; description?: string | null }
    ): Promise<{ ok: boolean; workspace?: Workspace; error?: string }> => {
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json().catch(() => ({}))) as {
          workspace?: Workspace;
          error?: string;
        };
        if (!res.ok || !data.workspace) {
          return { ok: false, error: data.error ?? `更新工作区失败 (${res.status})` };
        }
        set((state) => {
          if (!state.store) return state;
          return {
            store: {
              ...state.store,
              workspaces: state.store.workspaces.map((w) =>
                w.id === workspaceId ? data.workspace! : w
              ),
            },
          };
        });
        return { ok: true, workspace: data.workspace };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "更新工作区失败" };
      }
    },

    deleteWorkspace: async (workspaceId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
          method: "DELETE",
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? `删除工作区失败 (${res.status})` };
        }
        await get().fetchState(true);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "删除工作区失败" };
      }
    },

    transferWorkspaceOwnership: async (
      workspaceId: string,
      targetUserId: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/transfer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetUserId }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? `转让所有权失败 (${res.status})` };
        }
        await get().fetchState(false);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "转让所有权失败" };
      }
    },

    updateWorkspaceMemberRole: async (
      workspaceId: string,
      userId: string,
      role: "admin" | "member"
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? `变更成员角色失败 (${res.status})` };
        }
        await get().fetchState(false);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "变更成员角色失败" };
      }
    },

    removeWorkspaceMember: async (
      workspaceId: string,
      userId: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
          { method: "DELETE" }
        );
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? `移除成员失败 (${res.status})` };
        }
        const isSelf = get().currentUser?.id === userId;
        await get().fetchState(isSelf && get().activeWorkspaceId === workspaceId);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "移除成员失败" };
      }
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

    updateRuntimeMachineVisibility: async (
      machineId: string,
      visibility: RuntimeVisibility
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch(`/api/runtimes/machines/${encodeURIComponent(machineId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visibility }),
        });
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          return { ok: false, error: data.error ?? `更新机器可见范围失败 (${response.status})` };
        }
        await get().refreshRuntimes();
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "更新机器可见范围失败",
        };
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

    stopCloudSandbox: async (
      workspaceId: string,
      targetUserId?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const response = await fetch("/api/sandboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "stop",
            workspaceId,
            ...(targetUserId ? { targetUserId } : {}),
          }),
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

    reapCloudSandboxes: async (
      workspaceId: string
    ): Promise<{ ok: boolean; released?: number; reconciled?: number; error?: string }> => {
      try {
        const response = await fetch("/api/sandboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reap", workspaceId }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          released?: string[];
          reconciled?: string[];
          error?: string;
        };
        await get().refreshRuntimes();
        if (!response.ok) {
          return { ok: false, error: data.error ?? `回收空闲沙箱失败 (${response.status})` };
        }
        return {
          ok: true,
          released: data.released?.length ?? 0,
          reconciled: data.reconciled?.length ?? 0,
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "回收空闲沙箱失败",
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
