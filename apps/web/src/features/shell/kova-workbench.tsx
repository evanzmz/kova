"use client";

import { type ReactElement, useEffect, useMemo } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentChatPanel } from "@/features/agents/agent-chat-panel";
import { AuthScreen } from "@/features/auth/auth-screen";
import { WorkspaceFilesPanel } from "@/features/files/workspace-files-panel";
import { SecretaryChatPanel } from "@/features/secretary/secretary-chat-panel";
import { SettingsTab } from "@/features/settings/settings-tab";
import {
  type ExecutionSurface,
  getDefaultWorkspaceConnectorIds,
  hasWorkspacePermission,
  type ThinkingLevel,
} from "@kova/protocol";
import { isRoomActivelyViewed, updateTabFaviconBadge } from "@/lib/browser-notifications";
import { doesMessageMentionUser } from "@/lib/room-mentions";
import { useWorkbenchStore } from "@/stores/workbench-store";
import type {
  AgentRuntimeItem,
  ChatMessageItem,
  CustomAgentItem,
  PiRuntimeInfo,
  Room,
  RuntimeMachineItem,
  TaskItem,
  TaskSession,
} from "@/types/workbench";
import { BrowserTabBar } from "./browser-tab-bar";
import { GroupChatPanel } from "@/features/chat/group-chat-panel";
import { RoomThreadTab } from "@/features/chat/room-thread-tab";
import { LeftNavSidebar } from "./left-nav-sidebar";
import { TaskBoardPanel } from "@/features/tasks/task-board-panel";
import { TaskDetailTab } from "@/features/tasks/task-detail-tab";
import { TaskSessionTab } from "@/features/tasks/task-session-tab";

function deriveSnippetTitle(content: string, fallback: string): string {
  const firstLine = content
    .split("\n")
    .map((line) => line.replace(/^[#>*\-\d.\s`]+/, "").trim())
    .find((line) => line.length > 0);
  if (!firstLine) return fallback;
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine;
}

export function KovaWorkbench(): ReactElement {
  const currentUser = useWorkbenchStore((s) => s.currentUser);
  const authRequired = useWorkbenchStore((s) => s.authRequired);
  const hasAnyRegisteredUser = useWorkbenchStore((s) => s.hasAnyRegisteredUser);
  const store = useWorkbenchStore((s) => s.store);
  const piInfo = useWorkbenchStore((s) => s.piInfo);
  const loading = useWorkbenchStore((s) => s.loading);
  const loadError = useWorkbenchStore((s) => s.loadError);
  const realtimeConnected = useWorkbenchStore((s) => s.realtimeConnected);

  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const lastActiveRoomId = useWorkbenchStore((s) => s.lastActiveRoomId);
  const tabs = useWorkbenchStore((s) => s.tabs);
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  const tabHistory = useWorkbenchStore((s) => s.tabHistory);
  const historyIndex = useWorkbenchStore((s) => s.historyIndex);
  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const settingsSection = useWorkbenchStore((s) => s.settingsSection);
  const roomRightPanelByRoom = useWorkbenchStore((s) => s.roomRightPanelByRoom);
  const highlightedRoomMessageByRoom = useWorkbenchStore((s) => s.highlightedRoomMessageByRoom);
  const unreadDividerByRoom = useWorkbenchStore((s) => s.unreadDividerByRoom);

  const executionPrefsByScope = useWorkbenchStore((s) => s.executionPrefsByScope);
  const enabledConnectorsByWorkspace = useWorkbenchStore((s) => s.enabledConnectorsByWorkspace);
  const contextUsageByScope = useWorkbenchStore((s) => s.contextUsageByScope);
  const commandNoticeByScope = useWorkbenchStore((s) => s.commandNoticeByScope);
  const draftsByRoom = useWorkbenchStore((s) => s.draftsByRoom);
  const streamingByRoom = useWorkbenchStore((s) => s.streamingByRoom);
  const errorByRoom = useWorkbenchStore((s) => s.errorByRoom);
  const draftsByRoomThread = useWorkbenchStore((s) => s.draftsByRoomThread);
  const streamingByRoomThread = useWorkbenchStore((s) => s.streamingByRoomThread);
  const loadingByRoomThread = useWorkbenchStore((s) => s.loadingByRoomThread);
  const errorByRoomThread = useWorkbenchStore((s) => s.errorByRoomThread);
  const streamingByRoomTeamTask = useWorkbenchStore((s) => s.streamingByRoomTeamTask);
  const errorByRoomTeamTask = useWorkbenchStore((s) => s.errorByRoomTeamTask);
  const draftsByTaskSession = useWorkbenchStore((s) => s.draftsByTaskSession);
  const streamingByTaskSession = useWorkbenchStore((s) => s.streamingByTaskSession);
  const errorByTaskSession = useWorkbenchStore((s) => s.errorByTaskSession);
  const draftsBySecretary = useWorkbenchStore((s) => s.draftsBySecretary);
  const streamingBySecretary = useWorkbenchStore((s) => s.streamingBySecretary);
  const errorBySecretary = useWorkbenchStore((s) => s.errorBySecretary);
  const draftsByAgentChat = useWorkbenchStore((s) => s.draftsByAgentChat);
  const activeAgentSessionByTarget = useWorkbenchStore((s) => s.activeAgentSessionByTarget);
  const streamingByAgentChat = useWorkbenchStore((s) => s.streamingByAgentChat);
  const errorByAgentChat = useWorkbenchStore((s) => s.errorByAgentChat);

  const fetchState = useWorkbenchStore((s) => s.fetchState);
  const updateProfile = useWorkbenchStore((s) => s.updateProfile);
  const logout = useWorkbenchStore((s) => s.logout);
  const connectRealtime = useWorkbenchStore((s) => s.connectRealtime);
  const selectWorkspace = useWorkbenchStore((s) => s.selectWorkspace);
  const createWorkspace = useWorkbenchStore((s) => s.createWorkspace);
  const createRoom = useWorkbenchStore((s) => s.createRoom);
  const updateRoom = useWorkbenchStore((s) => s.updateRoom);
  const updateMyRoomPreferences = useWorkbenchStore((s) => s.updateMyRoomPreferences);
  const deleteRoom = useWorkbenchStore((s) => s.deleteRoom);
  const addRoomMember = useWorkbenchStore((s) => s.addRoomMember);
  const removeRoomMember = useWorkbenchStore((s) => s.removeRoomMember);
  const selectTab = useWorkbenchStore((s) => s.selectTab);
  const openSecretaryTab = useWorkbenchStore((s) => s.openSecretaryTab);
  const openSettingsTab = useWorkbenchStore((s) => s.openSettingsTab);
  const setSettingsSection = useWorkbenchStore((s) => s.setSettingsSection);
  const openRoomTab = useWorkbenchStore((s) => s.openRoomTab);
  const setRoomRightPanel = useWorkbenchStore((s) => s.setRoomRightPanel);
  const openRoomThreadTab = useWorkbenchStore((s) => s.openRoomThreadTab);
  const jumpToRoomMessage = useWorkbenchStore((s) => s.jumpToRoomMessage);
  const openAgentTab = useWorkbenchStore((s) => s.openAgentTab);
  const openBoardTab = useWorkbenchStore((s) => s.openBoardTab);
  const openFilesTab = useWorkbenchStore((s) => s.openFilesTab);
  const refreshFiles = useWorkbenchStore((s) => s.refreshFiles);
  const deleteWorkspaceFile = useWorkbenchStore((s) => s.deleteWorkspaceFile);
  const openTaskTab = useWorkbenchStore((s) => s.openTaskTab);
  const openTaskSessionTab = useWorkbenchStore((s) => s.openTaskSessionTab);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const reorderTabs = useWorkbenchStore((s) => s.reorderTabs);
  const goBack = useWorkbenchStore((s) => s.goBack);
  const goForward = useWorkbenchStore((s) => s.goForward);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const setRoomDraft = useWorkbenchStore((s) => s.setRoomDraft);
  const setRoomThreadDraft = useWorkbenchStore((s) => s.setRoomThreadDraft);
  const sendMessage = useWorkbenchStore((s) => s.sendMessage);
  const deleteRoomMessage = useWorkbenchStore((s) => s.deleteRoomMessage);
  const abortStreaming = useWorkbenchStore((s) => s.abortStreaming);
  const resetRoom = useWorkbenchStore((s) => s.resetRoom);
  const markRoomRead = useWorkbenchStore((s) => s.markRoomRead);
  const loadRoomThreadMessages = useWorkbenchStore((s) => s.loadRoomThreadMessages);
  const sendRoomThreadMessage = useWorkbenchStore((s) => s.sendRoomThreadMessage);
  const abortRoomThreadStreaming = useWorkbenchStore((s) => s.abortRoomThreadStreaming);
  const promoteRoomMessageToThread = useWorkbenchStore((s) => s.promoteRoomMessageToThread);
  const previewRoomThreadShare = useWorkbenchStore((s) => s.previewRoomThreadShare);
  const publishRoomThreadShare = useWorkbenchStore((s) => s.publishRoomThreadShare);
  const createTask = useWorkbenchStore((s) => s.createTask);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const createAndOpenTaskSession = useWorkbenchStore((s) => s.createAndOpenTaskSession);
  const sendTaskSessionMessage = useWorkbenchStore((s) => s.sendTaskSessionMessage);
  const abortTaskSessionStreaming = useWorkbenchStore((s) => s.abortTaskSessionStreaming);
  const setTaskSessionDraft = useWorkbenchStore((s) => s.setTaskSessionDraft);
  const addTaskAsset = useWorkbenchStore((s) => s.addTaskAsset);
  const updateTaskSessionRuntime = useWorkbenchStore((s) => s.updateTaskSessionRuntime);
  const deleteTaskSession = useWorkbenchStore((s) => s.deleteTaskSession);
  const deleteRoomThread = useWorkbenchStore((s) => s.deleteRoomThread);
  const sendSecretaryMessage = useWorkbenchStore((s) => s.sendSecretaryMessage);
  const abortSecretaryStreaming = useWorkbenchStore((s) => s.abortSecretaryStreaming);
  const resetSecretary = useWorkbenchStore((s) => s.resetSecretary);
  const setSecretaryDraft = useWorkbenchStore((s) => s.setSecretaryDraft);
  const createCustomAgent = useWorkbenchStore((s) => s.createCustomAgent);
  const deleteCustomAgent = useWorkbenchStore((s) => s.deleteCustomAgent);
  const requestAgentShare = useWorkbenchStore((s) => s.requestAgentShare);
  const reviewAgentShare = useWorkbenchStore((s) => s.reviewAgentShare);
  const unshareAgent = useWorkbenchStore((s) => s.unshareAgent);
  const updateWorkspace = useWorkbenchStore((s) => s.updateWorkspace);
  const deleteWorkspace = useWorkbenchStore((s) => s.deleteWorkspace);
  const transferWorkspaceOwnership = useWorkbenchStore((s) => s.transferWorkspaceOwnership);
  const removeWorkspaceMember = useWorkbenchStore((s) => s.removeWorkspaceMember);
  const setActiveAgentSession = useWorkbenchStore((s) => s.setActiveAgentSession);
  const createAgentChatSession = useWorkbenchStore((s) => s.createAgentChatSession);
  const updateAgentChatSessionWorkingDirectory = useWorkbenchStore(
    (s) => s.updateAgentChatSessionWorkingDirectory
  );
  const deleteAgentChatSession = useWorkbenchStore((s) => s.deleteAgentChatSession);
  const sendAgentChatMessage = useWorkbenchStore((s) => s.sendAgentChatMessage);
  const abortAgentChatStreaming = useWorkbenchStore((s) => s.abortAgentChatStreaming);
  const resetAgentChat = useWorkbenchStore((s) => s.resetAgentChat);
  const setAgentChatDraft = useWorkbenchStore((s) => s.setAgentChatDraft);
  const setScopeExecutionPrefs = useWorkbenchStore((s) => s.setScopeExecutionPrefs);
  const toggleScopeConnector = useWorkbenchStore((s) => s.toggleScopeConnector);
  const toggleWorkspaceConnector = useWorkbenchStore((s) => s.toggleWorkspaceConnector);
  const runPiCommand = useWorkbenchStore((s) => s.runPiCommand);
  const clearCommandNotice = useWorkbenchStore((s) => s.clearCommandNotice);
  const createModelProvider = useWorkbenchStore((s) => s.createModelProvider);
  const updateModelProvider = useWorkbenchStore((s) => s.updateModelProvider);
  const deleteModelProvider = useWorkbenchStore((s) => s.deleteModelProvider);
  const testModelProvider = useWorkbenchStore((s) => s.testModelProvider);
  const testDraftModelProvider = useWorkbenchStore((s) => s.testDraftModelProvider);
  const discoverProviderModels = useWorkbenchStore((s) => s.discoverProviderModels);
  const updateDecisionConfig = useWorkbenchStore((s) => s.updateDecisionConfig);
  const testDecisionConfig = useWorkbenchStore((s) => s.testDecisionConfig);

  const currentUserId = currentUser?.id;

  useEffect(() => {
    void fetchState(false);
  }, [fetchState]);

  useEffect(() => {
    if (!currentUserId || authRequired) return;
    return connectRealtime();
  }, [currentUserId, authRequired, connectRealtime]);

  const activeWorkspace = useMemo(
    () => store?.workspaces.find((w) => w.id === activeWorkspaceId) ?? store?.workspaces[0],
    [store, activeWorkspaceId]
  );

  const workspaceRooms = useMemo(
    () =>
      store && activeWorkspace
        ? store.rooms.filter((room) => room.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const roomsById = useMemo(() => {
    const map: Record<string, Room> = {};
    for (const room of workspaceRooms) {
      map[room.id] = room;
    }
    return map;
  }, [workspaceRooms]);

  const workspaceTasks = useMemo(
    () =>
      store && activeWorkspace
        ? store.tasks.filter((task) => task.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const tasksById = useMemo(() => {
    const map: Record<string, TaskItem> = {};
    for (const task of workspaceTasks) {
      map[task.id] = task;
    }
    return map;
  }, [workspaceTasks]);

  const taskSessionsById = useMemo(() => {
    const map: Record<string, TaskSession> = {};
    for (const session of store?.taskSessions ?? []) {
      map[session.id] = session;
    }
    return map;
  }, [store]);

  const unreadByRoom = useMemo(() => {
    const result: Record<string, { count: number; hasMention: boolean }> = {};
    if (!store) return result;
    const readAtMap = store.roomReadAtByRoom ?? {};
    const allRoomsById = new Map(store.rooms.map((r) => [r.id, r]));
    for (const [roomId, list] of Object.entries(store.messagesByRoom)) {
      const room = allRoomsById.get(roomId);
      const lastReadIso = readAtMap[roomId];
      const lastReadMs = lastReadIso ? new Date(lastReadIso).getTime() : 0;
      const isLoneInitialWelcome =
        lastReadMs === 0 &&
        list.length === 1 &&
        list[0].senderKind === "agent" &&
        Boolean(room) &&
        Math.abs(new Date(list[0].createdAt).getTime() - new Date(room!.createdAt).getTime()) <
          5_000;
      if (isLoneInitialWelcome) {
        result[roomId] = { count: 0, hasMention: false };
        continue;
      }
      let count = 0;
      let hasMention = false;
      for (const msg of list) {
        if (currentUser && msg.senderId === currentUser.id) continue;
        const msgMs = new Date(msg.createdAt).getTime();
        if (lastReadMs > 0 && msgMs <= lastReadMs) continue;
        count += 1;
        if (doesMessageMentionUser(msg, currentUser)) {
          hasMention = true;
        }
      }
      result[roomId] = { count, hasMention };
    }
    return result;
  }, [store, currentUser]);

  const { unreadByWorkspace, totalRoomUnread, hasAnyRoomMention } = useMemo(() => {
    const byWs: Record<string, { count: number; hasMention: boolean }> = {};
    let total = 0;
    let mentioned = false;
    for (const room of store?.rooms ?? []) {
      const info = unreadByRoom[room.id];
      if (!info || info.count <= 0) continue;
      total += info.count;
      if (info.hasMention) mentioned = true;
      const prevWs = byWs[room.workspaceId] ?? { count: 0, hasMention: false };
      byWs[room.workspaceId] = {
        count: prevWs.count + info.count,
        hasMention: prevWs.hasMention || info.hasMention,
      };
    }
    return { unreadByWorkspace: byWs, totalRoomUnread: total, hasAnyRoomMention: mentioned };
  }, [store?.rooms, unreadByRoom]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (totalRoomUnread > 0) {
      const countText = totalRoomUnread > 99 ? "99+" : String(totalRoomUnread);
      document.title = hasAnyRoomMention
        ? `[@] (${countText}) 新消息 — kova`
        : `(${countText}) 新群消息 — kova`;
    } else {
      document.title = "kova — 多人多 Agent 协作工作台";
    }
    updateTabFaviconBadge(totalRoomUnread, hasAnyRoomMention);
  }, [totalRoomUnread, hasAnyRoomMention]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const syncActiveRoomRead = () => {
      if (!activeTabId.startsWith("room:")) return;
      const roomId = activeTabId.slice("room:".length);
      if (!isRoomActivelyViewed(activeTabId, roomId)) return;
      if ((unreadByRoom[roomId]?.count ?? 0) > 0) {
        void markRoomRead(roomId);
      }
    };
    document.addEventListener("visibilitychange", syncActiveRoomRead);
    window.addEventListener("focus", syncActiveRoomRead);
    return () => {
      document.removeEventListener("visibilitychange", syncActiveRoomRead);
      window.removeEventListener("focus", syncActiveRoomRead);
    };
  }, [activeTabId, unreadByRoom, markRoomRead]);

  const workspaceRuntimeMachines = useMemo(
    () =>
      store && activeWorkspace
        ? (store.runtimeMachines ?? []).filter((m) => m.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const ownedLocalMachines = useMemo(
    () =>
      workspaceRuntimeMachines.filter(
        (m) =>
          m.kind === "local" && (!m.ownerUserId || !currentUser || m.ownerUserId === currentUser.id)
      ),
    [workspaceRuntimeMachines, currentUser]
  );

  const workspaceCustomAgents = useMemo(
    () =>
      store && activeWorkspace
        ? (store.agents ?? []).filter((a) => a.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const customAgentsById = useMemo(() => {
    const map: Record<string, CustomAgentItem> = {};
    for (const agent of workspaceCustomAgents) {
      map[agent.id] = agent;
    }
    return map;
  }, [workspaceCustomAgents]);

  const { runtimesById, machineByRuntimeId } = useMemo(() => {
    const rtMap: Record<string, AgentRuntimeItem> = {};
    const machineMap: Record<string, RuntimeMachineItem> = {};
    for (const machine of workspaceRuntimeMachines) {
      for (const rt of machine.runtimes) {
        rtMap[rt.id] = rt;
        machineMap[rt.id] = machine;
      }
    }
    return { runtimesById: rtMap, machineByRuntimeId: machineMap };
  }, [workspaceRuntimeMachines]);

  const workspaceRuntimeTokens = useMemo(
    () =>
      store && activeWorkspace
        ? (store.runtimeTokens ?? []).filter((t) => t.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const workspaceProviders = useMemo(
    () =>
      store && activeWorkspace
        ? (store.modelProviders ?? []).filter((p) => p.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const workspaceFiles = useMemo(
    () =>
      store && activeWorkspace
        ? (store.files ?? []).filter((f) => f.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const workspacePiInfo = useMemo<PiRuntimeInfo | null>(() => {
    const enabled = workspaceProviders.filter((p) => p.enabled && p.models.length > 0);
    const chosen = enabled.find((p) => p.isDefault) ?? enabled[0] ?? null;
    if (!chosen) {
      return piInfo
        ? {
            ...piInfo,
            provider: null,
            providerId: null,
            providerName: null,
            model: null,
            modelName: null,
            configured: false,
          }
        : null;
    }
    const model =
      chosen.models.find((m) => m.id === chosen.defaultModelId) ?? chosen.models[0] ?? null;
    return {
      provider: chosen.providerKey,
      providerId: chosen.id,
      providerName: chosen.name,
      model: model?.id ?? null,
      modelName: model?.name ?? model?.id ?? null,
      configured: Boolean(model),
      agentDir: piInfo?.agentDir ?? "",
      storageBackend: "postgresql+redis",
    };
  }, [workspaceProviders, piInfo]);

  const workspaceSecretaryMessages = useMemo(
    () =>
      store && activeWorkspace
        ? (store.secretaryMessagesByWorkspace?.[activeWorkspace.id] ?? [])
        : [],
    [store, activeWorkspace]
  );

  const workspaceTaskSessions = useMemo(
    () =>
      store && activeWorkspace
        ? (store.taskSessions ?? []).filter((s) => s.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const workspaceAgentChatSessions = useMemo(
    () =>
      store && activeWorkspace
        ? (store.agentChatSessions ?? []).filter((s) => s.workspaceId === activeWorkspace.id)
        : [],
    [store, activeWorkspace]
  );

  const streamingRoomIds = useMemo(() => new Set(Object.keys(streamingByRoom)), [streamingByRoom]);

  const streamingRoomThreadIds = useMemo(() => {
    const ids = new Set<string>(Object.keys(streamingByRoomThread));
    if (store?.threadsByRoom) {
      for (const room of workspaceRooms) {
        const threads = store.threadsByRoom[room.id] ?? [];
        for (const thread of threads) {
          if (thread.status === "running") {
            ids.add(thread.id);
            continue;
          }
          if (thread.kind === "team") {
            const teamTasks = store.teamTasksByThread?.[thread.id] ?? [];
            if (
              teamTasks.some(
                (t) =>
                  t.status === "running" ||
                  t.status === "queued" ||
                  Boolean(streamingByRoomTeamTask[t.id])
              )
            ) {
              ids.add(thread.id);
            }
          }
        }
      }
    }
    return ids;
  }, [store, workspaceRooms, streamingByRoomThread, streamingByRoomTeamTask]);

  const streamingTaskSessionIds = useMemo(
    () => new Set(Object.keys(streamingByTaskSession)),
    [streamingByTaskSession]
  );

  const streamingAgentSessionIds = useMemo(
    () => new Set(Object.keys(streamingByAgentChat)),
    [streamingByAgentChat]
  );

  const streamingAgentChatKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const streamKey of Object.keys(streamingByAgentChat)) {
      if (streamKey.startsWith("pending:")) {
        keys.add(streamKey.slice("pending:".length));
        continue;
      }
      const sess = (store?.agentChatSessions ?? []).find((s) => s.id === streamKey);
      if (sess) {
        keys.add(sess.targetKey);
      } else {
        keys.add(streamKey);
      }
    }
    return keys;
  }, [streamingByAgentChat, store?.agentChatSessions]);

  const workspaceEnabledConnectors = useMemo(
    () =>
      activeWorkspace
        ? (enabledConnectorsByWorkspace[activeWorkspace.id] ?? getDefaultWorkspaceConnectorIds())
        : [],
    [activeWorkspace, enabledConnectorsByWorkspace]
  );

  if (loading) {
    return (
      <div className="flex h-dvh w-full bg-background">
        <div className="w-60 shrink-0 space-y-3 border-r bg-sidebar p-3">
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-full" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 items-center gap-2 border-b bg-[#f3f3f5] px-3">
            <Skeleton className="h-7 w-28 rounded-lg" />
            <Skeleton className="h-7 w-24 rounded-lg" />
          </div>
          <div className="flex flex-1 flex-col gap-4 p-6">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="mx-auto h-24 w-full max-w-3xl" />
            <Skeleton className="mx-auto mt-auto h-14 w-full max-w-3xl" />
          </div>
        </div>
      </div>
    );
  }

  if (authRequired) {
    return (
      <AuthScreen
        hasAnyRegisteredUser={hasAnyRegisteredUser}
        onAuthenticated={() => {
          void fetchState(true);
        }}
      />
    );
  }

  const fallbackRoom = roomsById[lastActiveRoomId] ?? workspaceRooms[0];

  if (loadError || !store || !activeWorkspace) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-xl border bg-card p-6 text-center shadow-xs">
          <p className="text-sm font-medium text-foreground">{loadError ?? "工作台初始化失败"}</p>
          <button
            type="button"
            onClick={() => void fetchState(true)}
            className="mt-4 rounded-lg bg-primary px-4 py-2 text-xs text-primary-foreground"
          >
            重新加载
          </button>
        </div>
      </div>
    );
  }

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const activeRoomPanel =
    activeTab?.kind === "room" ? roomRightPanelByRoom[activeTab.roomId] : undefined;
  const activeRoomThreadId = activeRoomPanel?.kind === "thread" ? activeRoomPanel.threadId : null;
  const activeChatRoom =
    activeTab?.kind === "room" ? (roomsById[activeTab.roomId] ?? fallbackRoom) : fallbackRoom;
  const activeTask = activeTab?.kind === "task" ? tasksById[activeTab.taskId] : undefined;
  const activeSession =
    activeTab?.kind === "task-session" ? taskSessionsById[activeTab.sessionId] : undefined;
  const activeSessionTask =
    activeTab?.kind === "task-session" ? tasksById[activeTab.taskId] : undefined;
  const activeRoomThreadRoom =
    activeTab?.kind === "room-thread" ? roomsById[activeTab.roomId] : undefined;
  const activeRoomThread =
    activeTab?.kind === "room-thread"
      ? (store.threadsByRoom?.[activeTab.roomId] ?? []).find((t) => t.id === activeTab.threadId)
      : undefined;
  const activeRoomThreadTriggerMsg =
    activeRoomThreadRoom && activeRoomThread
      ? (store.messagesByRoom[activeRoomThreadRoom.id] ?? []).find(
          (m) => m.id === activeRoomThread.triggerMessageId
        )
      : undefined;
  const activeRoomThreadContextMsgs = (() => {
    if (!activeRoomThreadRoom || !activeRoomThread) return undefined;
    const roomMsgs = store.messagesByRoom[activeRoomThreadRoom.id] ?? [];
    const idx = roomMsgs.findIndex((m) => m.id === activeRoomThread.triggerMessageId);
    if (idx === -1) return undefined;
    return roomMsgs.slice(Math.max(0, idx - 3), idx + 1);
  })();
  const defaultHumanName =
    currentUser?.name ?? fallbackRoom?.members.find((m) => m.kind === "human")?.name ?? "me";
  const activeWorkspaceMembers = store.membersByWorkspace?.[activeWorkspace.id] ?? [];
  const activeWorkspaceMemberCount = activeWorkspaceMembers.length;

  const handleConvertMessageToTask = async (message: ChatMessageItem): Promise<void> => {
    const title = deriveSnippetTitle(message.content, `${message.senderName} 的群聊消息`);
    const created = await createTask({
      roomId: message.roomId,
      title,
      description: `来源群聊消息（${message.senderName}）：\n\n${message.content}`,
      status: "todo",
      priority: "medium",
    });
    if (created) {
      openTaskTab(created);
    }
  };

  const handleSaveSnippetAsset = async (
    task: TaskItem,
    session: TaskSession,
    message: ChatMessageItem
  ): Promise<boolean> => {
    const title = deriveSnippetTitle(message.content, `${session.title} 回复片段`);
    const created = await addTaskAsset(task.id, {
      sessionId: session.id,
      kind: "snippet",
      title,
      content: message.content,
    });
    return Boolean(created);
  };

  const getSurfaceExecutionProps = (
    scopeKey: string,
    scopeType: ExecutionSurface,
    scopeId: string
  ) => ({
    providers: workspaceProviders,
    prefs: executionPrefsByScope[scopeKey],
    enabledWorkspaceConnectorIds: workspaceEnabledConnectors,
    contextUsage: contextUsageByScope[scopeKey] ?? null,
    commandNotice: commandNoticeByScope[scopeKey] ?? null,
    onSelectModelAndThinking: (patch: {
      providerId: string | null;
      modelId: string | null;
      thinkingLevel?: ThinkingLevel;
    }) => setScopeExecutionPrefs(scopeKey, patch),
    onToggleConnector: (connectorId: string, enabled: boolean) =>
      toggleScopeConnector(scopeKey, scopeType, activeWorkspace.id, connectorId, enabled),
    onRunPiCommand: async (command: "compact" | "session", customInstructions?: string) => {
      await runPiCommand({
        command,
        scopeType,
        scopeId,
        workspaceId: activeWorkspace.id,
        customInstructions,
      });
    },
    onDismissNotice: () => clearCommandNotice(scopeKey),
    onOpenSettingsTab: openSettingsTab,
  });

  return (
    <ToastProvider
      position="top-right"
      limit={5}
      viewportClassName="[--toast-y:--spacing(14)] sm:[--toast-x:--spacing(5)]"
    >
      <TooltipProvider delay={200}>
        <main className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
          {/* Left Full-Height Sidebar: Workspace + kova + 功能区 + 群聊列表区 + 智能体 + 设置 */}
          {sidebarOpen && (
            <LeftNavSidebar
              currentUser={currentUser}
              workspaces={store.workspaces}
              activeWorkspace={activeWorkspace}
              workspaceMembers={activeWorkspaceMembers}
              rooms={workspaceRooms}
              threadsByRoom={store.threadsByRoom ?? {}}
              customAgents={workspaceCustomAgents}
              agentChatSessions={workspaceAgentChatSessions}
              activeAgentSessionByTarget={activeAgentSessionByTarget}
              taskSessions={workspaceTaskSessions}
              tasksById={tasksById}
              runtimeMachines={workspaceRuntimeMachines}
              activeTabId={activeTab?.id ?? ""}
              activeRoomThreadId={activeRoomThreadId}
              taskCount={workspaceTasks.length}
              fileCount={workspaceFiles.length}
              unreadByRoom={unreadByRoom}
              unreadByWorkspace={unreadByWorkspace}
              streamingRoomIds={streamingRoomIds}
              streamingRoomThreadIds={streamingRoomThreadIds}
              streamingTaskSessionIds={streamingTaskSessionIds}
              streamingAgentSessionIds={streamingAgentSessionIds}
              streamingAgentChatKeys={streamingAgentChatKeys}
              secretaryStreaming={Boolean(streamingBySecretary[activeWorkspace.id])}
              piInfo={workspacePiInfo}
              onSelectWorkspace={selectWorkspace}
              onCreateWorkspace={createWorkspace}
              onOpenSecretaryTab={openSecretaryTab}
              onOpenSettingsTab={openSettingsTab}
              onOpenBoardTab={openBoardTab}
              onOpenFilesTab={openFilesTab}
              onOpenRoomTab={openRoomTab}
              onOpenRoomThread={openRoomThreadTab}
              onOpenAgentTab={openAgentTab}
              onOpenTaskSessionTab={openTaskSessionTab}
              onDeleteTaskSession={deleteTaskSession}
              onDeleteRoomThread={deleteRoomThread}
              onDeleteAgentChatSession={deleteAgentChatSession}
              onCreateRoom={createRoom}
              onCreateCustomAgent={createCustomAgent}
              onLogout={logout}
            />
          )}

          {/* Right Main Area: Browser-Style Tab Bar strictly above Right Canvas */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
            <BrowserTabBar
              tabs={tabs}
              activeTabId={activeTab?.id ?? ""}
              rooms={workspaceRooms}
              allRooms={store.rooms}
              workspaces={store.workspaces}
              activeWorkspaceId={activeWorkspace.id}
              messagesByRoom={store.messagesByRoom}
              roomsById={roomsById}
              unreadByRoom={unreadByRoom}
              realtimeConnected={realtimeConnected}
              threadsByRoom={store.threadsByRoom ?? {}}
              customAgentsById={customAgentsById}
              runtimesById={runtimesById}
              tasksById={tasksById}
              taskSessionsById={taskSessionsById}
              canGoBack={historyIndex > 0}
              canGoForward={historyIndex < tabHistory.length - 1}
              sidebarOpen={sidebarOpen}
              onSelectTab={selectTab}
              onCloseTab={closeTab}
              onReorderTabs={reorderTabs}
              onOpenSecretaryTab={openSecretaryTab}
              onOpenSettingsTab={() => openSettingsTab("providers")}
              onOpenNotificationSettings={() => openSettingsTab("notifications")}
              onOpenBoardTab={openBoardTab}
              onOpenFilesTab={openFilesTab}
              onOpenRoomTab={openRoomTab}
              onMarkAllRoomsRead={(roomIds) => {
                for (const rid of roomIds) {
                  void markRoomRead(rid);
                }
              }}
              onGoBack={goBack}
              onGoForward={goForward}
              onToggleSidebar={toggleSidebar}
            />

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
              {!activeTab || activeTab.kind === "secretary" ? (
                <SecretaryChatPanel
                  workspace={activeWorkspace}
                  messages={workspaceSecretaryMessages}
                  streaming={streamingBySecretary[activeWorkspace.id] ?? null}
                  errorBanner={errorBySecretary[activeWorkspace.id] ?? null}
                  {...getSurfaceExecutionProps(
                    `secretary:${activeWorkspace.id}`,
                    "secretary",
                    activeWorkspace.id
                  )}
                  draft={draftsBySecretary[activeWorkspace.id] ?? []}
                  onDraftChange={(val) => setSecretaryDraft(activeWorkspace.id, val)}
                  onSendMessage={(content, attachmentFileIds) =>
                    sendSecretaryMessage(activeWorkspace.id, content, attachmentFileIds)
                  }
                  onAbortStreaming={() => abortSecretaryStreaming(activeWorkspace.id)}
                  onResetConversation={() => resetSecretary(activeWorkspace.id)}
                />
              ) : activeTab.kind === "files" ? (
                <WorkspaceFilesPanel
                  workspace={activeWorkspace}
                  currentUserId={currentUser?.id}
                  currentRole={store.rolesByWorkspace?.[activeWorkspace.id] ?? "member"}
                  files={workspaceFiles}
                  roomsById={roomsById}
                  tasksById={tasksById}
                  onRefresh={() => refreshFiles(activeWorkspace.id)}
                  onDeleteFile={deleteWorkspaceFile}
                  onOpenRoomTab={openRoomTab}
                  onOpenTaskTab={openTaskTab}
                />
              ) : activeTab.kind === "settings" ? (
                <SettingsTab
                  workspace={activeWorkspace}
                  currentRole={store.rolesByWorkspace?.[activeWorkspace.id] ?? "member"}
                  currentUser={currentUser}
                  members={activeWorkspaceMembers}
                  customAgents={workspaceCustomAgents}
                  workspaceCount={store.workspaces.length}
                  memberCount={activeWorkspaceMemberCount}
                  activeSection={settingsSection}
                  providers={workspaceProviders}
                  decisionConfig={store.decisionConfigByWorkspace?.[activeWorkspace.id] ?? null}
                  machines={workspaceRuntimeMachines}
                  tokens={workspaceRuntimeTokens}
                  enabledConnectorIds={workspaceEnabledConnectors}
                  piInfo={workspacePiInfo}
                  onSelectSection={setSettingsSection}
                  onUpdateWorkspace={updateWorkspace}
                  onDeleteWorkspace={deleteWorkspace}
                  onTransferOwnership={transferWorkspaceOwnership}
                  onLeaveWorkspace={removeWorkspaceMember}
                  onReviewAgentShare={reviewAgentShare}
                  onUnshareAgent={unshareAgent}
                  onCreateProvider={createModelProvider}
                  onUpdateProvider={updateModelProvider}
                  onDeleteProvider={deleteModelProvider}
                  onTestProvider={testModelProvider}
                  onTestDraftProvider={testDraftModelProvider}
                  onDiscoverProviderModels={discoverProviderModels}
                  onUpdateDecisionConfig={updateDecisionConfig}
                  onTestDecisionConfig={testDecisionConfig}
                  onToggleWorkspaceConnector={toggleWorkspaceConnector}
                  onUpdateProfile={updateProfile}
                />
              ) : activeTab.kind === "agent" ? (
                (() => {
                  const targetKey = `${activeTab.targetKind}:${activeTab.targetId}`;
                  const customAgent =
                    activeTab.targetKind === "custom"
                      ? customAgentsById[activeTab.targetId]
                      : undefined;
                  const runtime =
                    activeTab.targetKind === "runtime"
                      ? runtimesById[activeTab.targetId]
                      : undefined;
                  const machine =
                    activeTab.targetKind === "runtime"
                      ? machineByRuntimeId[activeTab.targetId]
                      : undefined;
                  const targetSessions = workspaceAgentChatSessions
                    .filter((s) => s.targetKey === targetKey)
                    .sort(
                      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
                    );
                  const selectedSessionId = activeAgentSessionByTarget[targetKey];
                  const activeAgentSession =
                    (selectedSessionId
                      ? targetSessions.find((s) => s.id === selectedSessionId)
                      : undefined) ??
                    targetSessions[0] ??
                    null;
                  const activeMessages = activeAgentSession
                    ? activeAgentSession.messages
                    : (store.agentChatMessagesByTarget?.[targetKey] ?? []);
                  const activeStreaming =
                    (activeAgentSession
                      ? streamingByAgentChat[activeAgentSession.id]
                      : undefined) ??
                    streamingByAgentChat[`pending:${targetKey}`] ??
                    null;
                  return (
                    <AgentChatPanel
                      key={targetKey}
                      workspace={activeWorkspace}
                      currentUserId={currentUser?.id}
                      currentRole={store.rolesByWorkspace?.[activeWorkspace.id] ?? "member"}
                      targetKey={targetKey}
                      targetKind={activeTab.targetKind}
                      customAgent={customAgent}
                      runtime={runtime}
                      machine={machine}
                      ownedLocalMachines={ownedLocalMachines}
                      messages={activeMessages}
                      sessions={targetSessions}
                      activeSession={activeAgentSession}
                      streaming={activeStreaming}
                      errorBanner={errorByAgentChat[targetKey] ?? null}
                      {...getSurfaceExecutionProps(
                        `agent-chat:${targetKey}`,
                        "agent_chat",
                        activeAgentSession?.id ?? targetKey
                      )}
                      draft={draftsByAgentChat[targetKey] ?? []}
                      onDraftChange={(val) => setAgentChatDraft(targetKey, val)}
                      onSendMessage={(content, attachmentFileIds) =>
                        sendAgentChatMessage(
                          activeWorkspace.id,
                          targetKey,
                          content,
                          attachmentFileIds,
                          activeAgentSession?.id
                        )
                      }
                      onAbortStreaming={() =>
                        abortAgentChatStreaming(
                          activeWorkspace.id,
                          targetKey,
                          activeAgentSession?.id
                        )
                      }
                      onCreateNewSession={async () => {
                        await createAgentChatSession(activeWorkspace.id, targetKey);
                      }}
                      onSelectSession={(sessionId) => setActiveAgentSession(targetKey, sessionId)}
                      onUpdateSessionWorkingDirectory={(sessionId, workingDirectory) =>
                        updateAgentChatSessionWorkingDirectory(
                          sessionId,
                          targetKey,
                          workingDirectory
                        )
                      }
                      onSwitchWorkingDirectoryNewSession={async (workingDirectory) => {
                        const created = await createAgentChatSession(
                          activeWorkspace.id,
                          targetKey,
                          {
                            workingDirectory,
                            forceNew: true,
                          }
                        );
                        return created
                          ? { ok: true }
                          : { ok: false, error: "创建新工作目录会话失败" };
                      }}
                      onResetConversation={() =>
                        resetAgentChat(activeWorkspace.id, targetKey, activeAgentSession?.id)
                      }
                      onDeleteCustomAgent={
                        customAgent ? () => deleteCustomAgent(customAgent.id) : undefined
                      }
                      onRequestAgentShare={requestAgentShare}
                      onUnshareAgent={unshareAgent}
                    />
                  );
                })()
              ) : activeTab.kind === "board" ? (
                <TaskBoardPanel
                  tasks={workspaceTasks}
                  roomsById={roomsById}
                  activeRoomId={fallbackRoom?.id ?? ""}
                  activeRoomName={fallbackRoom?.name ?? ""}
                  defaultAssigneeName={defaultHumanName}
                />
              ) : activeTab.kind === "task" && activeTask ? (
                <TaskDetailTab
                  key={activeTask.id}
                  task={activeTask}
                  roomName={roomsById[activeTask.roomId]?.name ?? ""}
                  canSendToChat={workspaceRooms.length > 0}
                />
              ) : activeTab.kind === "task-session" && activeSession && activeSessionTask ? (
                <TaskSessionTab
                  key={activeSession.id}
                  task={activeSessionTask}
                  session={activeSession}
                  currentUserId={currentUser?.id}
                  customAgents={workspaceCustomAgents}
                  streaming={streamingByTaskSession[activeSession.id] ?? null}
                  errorBanner={errorByTaskSession[activeSession.id] ?? null}
                  piInfo={workspacePiInfo}
                  runtimeMachines={workspaceRuntimeMachines}
                  {...getSurfaceExecutionProps(
                    `task-session:${activeSession.id}`,
                    "task_session",
                    activeSession.id
                  )}
                  draft={draftsByTaskSession[activeSession.id] ?? []}
                  onDraftChange={(val) => setTaskSessionDraft(activeSession.id, val)}
                  onBackToTask={() => openTaskTab(activeSessionTask)}
                  onUpdateTask={(patch) => updateTask(activeSessionTask.id, patch)}
                  onChangeExecutor={(executor) =>
                    updateTaskSessionRuntime(activeSession.id, executor.runtimeId, {
                      agentId: executor.agentId,
                      agentName: executor.agentName,
                    })
                  }
                  onCreateNewSession={async () => {
                    await createAndOpenTaskSession(activeSessionTask, {
                      autoTransitionStatus: false,
                    });
                  }}
                  onSendMessage={(content, attachmentFileIds) =>
                    sendTaskSessionMessage(activeSession.id, content, attachmentFileIds)
                  }
                  onAbortStreaming={() => abortTaskSessionStreaming(activeSession.id)}
                  onSaveSnippetAsset={(msg) =>
                    handleSaveSnippetAsset(activeSessionTask, activeSession, msg)
                  }
                />
              ) : activeTab.kind === "room-thread" && activeRoomThread && activeRoomThreadRoom ? (
                <RoomThreadTab
                  key={activeRoomThread.id}
                  room={activeRoomThreadRoom}
                  thread={activeRoomThread}
                  triggerMessage={activeRoomThreadTriggerMsg}
                  contextMessages={activeRoomThreadContextMsgs}
                  teamTasks={store.teamTasksByThread?.[activeRoomThread.id] ?? []}
                  messages={store.threadMessagesByThread?.[activeRoomThread.id] ?? []}
                  isLoadingMessages={Boolean(loadingByRoomThread[activeRoomThread.id])}
                  streaming={streamingByRoomThread[activeRoomThread.id] ?? null}
                  streamingByTeamTask={streamingByRoomTeamTask}
                  errorBanner={errorByRoomThread[activeRoomThread.id] ?? null}
                  errorByTeamTask={errorByRoomTeamTask}
                  currentUserId={currentUser?.id}
                  {...getSurfaceExecutionProps(
                    `room-thread:${activeRoomThread.id}`,
                    "room_thread",
                    activeRoomThread.id
                  )}
                  draft={draftsByRoomThread[activeRoomThread.id] ?? []}
                  onDraftChange={(val) => setRoomThreadDraft(activeRoomThread.id, val)}
                  onLoadMessages={() =>
                    loadRoomThreadMessages(activeRoomThreadRoom.id, activeRoomThread.id)
                  }
                  onSendMessage={(content, attachmentFileIds) =>
                    sendRoomThreadMessage(
                      activeRoomThreadRoom.id,
                      activeRoomThread.id,
                      content,
                      attachmentFileIds
                    )
                  }
                  onAbortStreaming={() => abortRoomThreadStreaming(activeRoomThread.id)}
                  onPreviewShare={() =>
                    previewRoomThreadShare(activeRoomThreadRoom.id, activeRoomThread.id)
                  }
                  onPublishShare={(content) =>
                    publishRoomThreadShare(activeRoomThreadRoom.id, activeRoomThread.id, content)
                  }
                  onBackToRoom={() => openRoomTab(activeRoomThreadRoom.id)}
                  onJumpToTriggerMessage={(messageId) =>
                    jumpToRoomMessage(activeRoomThreadRoom.id, messageId)
                  }
                />
              ) : activeTab.kind === "room-thread" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                  <p className="text-sm font-medium text-foreground">该会话已不存在或无权访问</p>
                  <button
                    type="button"
                    onClick={() =>
                      activeRoomThreadRoom
                        ? openRoomTab(activeRoomThreadRoom.id)
                        : openSecretaryTab()
                    }
                    className="rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    {activeRoomThreadRoom ? `返回 #${activeRoomThreadRoom.name}` : "返回 kova"}
                  </button>
                </div>
              ) : activeChatRoom ? (
                <GroupChatPanel
                  key={activeChatRoom.id}
                  room={activeChatRoom}
                  currentUserId={currentUser?.id}
                  currentUserHandle={currentUser?.handle}
                  currentUserName={currentUser?.name}
                  unreadDivider={unreadDividerByRoom[activeChatRoom.id]}
                  currentRole={store.rolesByWorkspace?.[activeChatRoom.workspaceId] ?? "member"}
                  canDeleteRoom={
                    !activeChatRoom.isDefault &&
                    (hasWorkspacePermission(
                      store.rolesByWorkspace?.[activeChatRoom.workspaceId] ?? "member",
                      "room:manage_any"
                    ) ||
                      Boolean(currentUser?.id && activeChatRoom.createdByUserId === currentUser.id))
                  }
                  rightPanelMode={roomRightPanelByRoom[activeChatRoom.id]}
                  onRightPanelModeChange={(mode) => setRoomRightPanel(activeChatRoom.id, mode)}
                  highlightedExternalMessageId={highlightedRoomMessageByRoom[activeChatRoom.id]}
                  onOpenThreadInTab={(threadId) => openRoomThreadTab(activeChatRoom.id, threadId)}
                  workspaceAgents={workspaceCustomAgents}
                  workspaceMachines={workspaceRuntimeMachines}
                  workspaceMembers={activeWorkspaceMembers}
                  tasks={workspaceTasks}
                  taskSessions={workspaceTaskSessions}
                  defaultAssigneeName={defaultHumanName}
                  messages={store.messagesByRoom[activeChatRoom.id] ?? []}
                  threads={store.threadsByRoom?.[activeChatRoom.id] ?? []}
                  teamTasksByThread={store.teamTasksByThread ?? {}}
                  threadMessagesByThread={store.threadMessagesByThread ?? {}}
                  loadingByThread={loadingByRoomThread}
                  streaming={streamingByRoom[activeChatRoom.id] ?? null}
                  streamingByThread={streamingByRoomThread}
                  streamingByTeamTask={streamingByRoomTeamTask}
                  errorBanner={errorByRoom[activeChatRoom.id] ?? null}
                  errorByThread={errorByRoomThread}
                  errorByTeamTask={errorByRoomTeamTask}
                  {...getSurfaceExecutionProps(
                    `room:${activeChatRoom.id}`,
                    "room",
                    activeChatRoom.id
                  )}
                  draft={draftsByRoom[activeChatRoom.id] ?? []}
                  draftsByThread={draftsByRoomThread}
                  onDraftChange={(val) => setRoomDraft(activeChatRoom.id, val)}
                  onThreadDraftChange={setRoomThreadDraft}
                  getThreadExecutionProps={(threadId) =>
                    getSurfaceExecutionProps(`room-thread:${threadId}`, "room_thread", threadId)
                  }
                  onLoadThreadMessages={(threadId) =>
                    loadRoomThreadMessages(activeChatRoom.id, threadId)
                  }
                  onSendThreadMessage={(threadId, content, attachmentFileIds) =>
                    sendRoomThreadMessage(activeChatRoom.id, threadId, content, attachmentFileIds)
                  }
                  onAbortThreadStreaming={abortRoomThreadStreaming}
                  onPromoteMessageToThread={(messageId) =>
                    promoteRoomMessageToThread(activeChatRoom.id, messageId)
                  }
                  onPreviewThreadShare={(threadId) =>
                    previewRoomThreadShare(activeChatRoom.id, threadId)
                  }
                  onPublishThreadShare={(threadId, content) =>
                    publishRoomThreadShare(activeChatRoom.id, threadId, content)
                  }
                  onUpdateRoom={(patch) => updateRoom(activeChatRoom.id, patch)}
                  onUpdateMyRoomPreferences={(patch) =>
                    updateMyRoomPreferences(activeChatRoom.id, patch)
                  }
                  onDeleteRoom={() => deleteRoom(activeChatRoom.id)}
                  onAddRoomMember={(input) => addRoomMember(activeChatRoom.id, input)}
                  onRemoveRoomMember={(memberId) => removeRoomMember(activeChatRoom.id, memberId)}
                  onSendMessage={(payload) => sendMessage(activeChatRoom.id, payload)}
                  onDeleteMessage={(messageId) => deleteRoomMessage(activeChatRoom.id, messageId)}
                  onConvertMessageToTask={handleConvertMessageToTask}
                  onOpenTask={openTaskTab}
                  onCreateTask={createTask}
                  onUpdateTask={updateTask}
                  onAbortStreaming={() => abortStreaming(activeChatRoom.id)}
                  onResetRoom={() => resetRoom(activeChatRoom.id)}
                />
              ) : (
                <SecretaryChatPanel
                  workspace={activeWorkspace}
                  messages={workspaceSecretaryMessages}
                  streaming={streamingBySecretary[activeWorkspace.id] ?? null}
                  errorBanner={errorBySecretary[activeWorkspace.id] ?? null}
                  {...getSurfaceExecutionProps(
                    `secretary:${activeWorkspace.id}`,
                    "secretary",
                    activeWorkspace.id
                  )}
                  draft={draftsBySecretary[activeWorkspace.id] ?? []}
                  onDraftChange={(val) => setSecretaryDraft(activeWorkspace.id, val)}
                  onSendMessage={(content, attachmentFileIds) =>
                    sendSecretaryMessage(activeWorkspace.id, content, attachmentFileIds)
                  }
                  onAbortStreaming={() => abortSecretaryStreaming(activeWorkspace.id)}
                  onResetConversation={() => resetSecretary(activeWorkspace.id)}
                />
              )}
            </div>
          </div>
        </main>
      </TooltipProvider>
    </ToastProvider>
  );
}
