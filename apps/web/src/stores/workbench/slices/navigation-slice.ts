import type { AgentChatTargetKind, SettingsSection, WorkbenchTab } from "@/types/workbench";
import {
  buildInitialTabs,
  type RoomRightPanelMode,
  type WorkbenchGet,
  type WorkbenchSet,
} from "../types";

export function createNavigationSlice(set: WorkbenchSet, get: WorkbenchGet) {
  const discardIfEmptyTaskSession = (tabId: string): void => {
    if (!tabId.startsWith("task-session:")) return;
    const sessionId = tabId.slice("task-session:".length);
    if (!sessionId) return;

    const { store, streamingByTaskSession } = get();
    if (!store) return;
    const session = (store.taskSessions ?? []).find((s) => s.id === sessionId);
    if (!session || session.messages.length > 0 || streamingByTaskSession[sessionId]) {
      return;
    }

    set((state) => {
      if (!state.store) return state;
      const nextTabs = state.tabs.filter((t) => t.id !== tabId);
      const nextHistory = state.tabHistory.filter((id) => id !== tabId);
      const nextHistoryIndex = Math.max(
        0,
        nextHistory.lastIndexOf(state.activeTabId) !== -1
          ? nextHistory.lastIndexOf(state.activeTabId)
          : Math.min(state.historyIndex, nextHistory.length - 1)
      );
      return {
        tabs: nextTabs,
        tabHistory: nextHistory,
        historyIndex: nextHistoryIndex,
        store: {
          ...state.store,
          taskSessions: (state.store.taskSessions ?? []).filter((s) => s.id !== sessionId),
        },
      };
    });

    void fetch(`/api/task-sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { deleted?: boolean; task?: { id: string } };
        if (data.deleted && data.task) {
          set((state) => {
            if (!state.store) return state;
            return {
              store: {
                ...state.store,
                tasks: state.store.tasks.map((item) =>
                  item.id === data.task!.id ? (data.task as typeof item) : item
                ),
              },
            };
          });
        }
      })
      .catch(() => {});
  };

  const pushHistory = (tabId: string): void => {
    const prevActiveTabId = get().activeTabId;
    if (prevActiveTabId && prevActiveTabId !== tabId && prevActiveTabId.startsWith("room:")) {
      get().clearRoomUnreadDivider(prevActiveTabId.slice("room:".length));
    }
    set((state) => {
      const sliced = state.tabHistory.slice(0, state.historyIndex + 1);
      if (sliced[sliced.length - 1] === tabId) {
        return { activeTabId: tabId };
      }
      const nextHistory = [...sliced, tabId];
      return {
        activeTabId: tabId,
        tabHistory: nextHistory,
        historyIndex: nextHistory.length - 1,
      };
    });
    if (prevActiveTabId && prevActiveTabId !== tabId) {
      discardIfEmptyTaskSession(prevActiveTabId);
    }
  };

  const openOrFocusTab = (tab: WorkbenchTab): void => {
    set((state) => {
      const exists = state.tabs.some((item) => item.id === tab.id);
      return {
        tabs: exists ? state.tabs : [...state.tabs, tab],
        lastActiveRoomId: tab.kind === "room" ? tab.roomId : state.lastActiveRoomId,
      };
    });
    pushHistory(tab.id);
  };

  return {
    activeWorkspaceId: "",
    lastActiveRoomId: "",
    tabs: [] as WorkbenchTab[],
    activeTabId: "",
    tabHistory: [] as string[],
    historyIndex: 0,
    sidebarOpen: true,
    settingsSection: "providers" as SettingsSection,
    roomRightPanelByRoom: {} as Record<string, RoomRightPanelMode | undefined>,
    highlightedRoomMessageByRoom: {} as Record<string, string | undefined>,

    taskViewMode: "kanban" as const,
    taskScope: "all" as const,
    taskSearchQuery: "",
    taskFilterOpen: false,
    taskPriorityFilter: "all" as const,
    createTaskOpen: false,
    createTaskStatus: "backlog" as const,

    selectWorkspace: (workspaceId: string) => {
      const firstRoom = get().store?.rooms.find((r) => r.workspaceId === workspaceId);
      const nextTabs = buildInitialTabs();
      set({
        activeWorkspaceId: workspaceId,
        lastActiveRoomId: firstRoom?.id ?? "",
        tabs: nextTabs,
        activeTabId: nextTabs[0].id,
        tabHistory: [nextTabs[0].id],
        historyIndex: 0,
        roomRightPanelByRoom: {},
        highlightedRoomMessageByRoom: {},
      });
    },

    selectTab: (tabId: string) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab?.kind === "room") {
        set({ lastActiveRoomId: tab.roomId });
        void get().markRoomRead(tab.roomId);
      }
      pushHistory(tabId);
    },

    openSecretaryTab: () => {
      openOrFocusTab({ id: "kova", kind: "secretary" });
    },

    openSettingsTab: (section?: SettingsSection) => {
      if (section) {
        set({ settingsSection: section });
      }
      openOrFocusTab({ id: "settings", kind: "settings" });
      const targetSection = section ?? get().settingsSection;
      if (targetSection === "runtimes") {
        void get().refreshRuntimes();
      } else if (targetSection === "providers") {
        void get().refreshProviders();
      }
    },

    setSettingsSection: (section: SettingsSection) => {
      set({ settingsSection: section });
      if (section === "runtimes") {
        void get().refreshRuntimes();
      } else if (section === "providers") {
        void get().refreshProviders();
      }
    },

    openRoomTab: (roomId: string) => {
      const targetRoom = get().store?.rooms.find((r) => r.id === roomId);
      if (targetRoom && targetRoom.workspaceId !== get().activeWorkspaceId) {
        const nextTabs = buildInitialTabs();
        const fallbackId = nextTabs[0]?.id ?? "kova";
        set({
          activeWorkspaceId: targetRoom.workspaceId,
          lastActiveRoomId: roomId,
          tabs: nextTabs,
          activeTabId: fallbackId,
          tabHistory: [fallbackId],
          historyIndex: 0,
          roomRightPanelByRoom: {},
          highlightedRoomMessageByRoom: {},
        });
      }
      openOrFocusTab({ id: `room:${roomId}`, kind: "room", roomId });
      void get().markRoomRead(roomId);
    },

    setRoomRightPanel: (roomId: string, mode: RoomRightPanelMode) => {
      set((state) => ({
        roomRightPanelByRoom: {
          ...state.roomRightPanelByRoom,
          [roomId]: mode,
        },
      }));
    },

    openRoomThread: (roomId: string, threadId: string) => {
      set((state) => ({
        roomRightPanelByRoom: {
          ...state.roomRightPanelByRoom,
          [roomId]: { kind: "thread", threadId },
        },
      }));
      get().openRoomTab(roomId);
    },

    openRoomThreadTab: (roomId: string, threadId: string) => {
      openOrFocusTab({
        id: `room-thread:${threadId}`,
        kind: "room-thread",
        roomId,
        threadId,
      });
    },

    jumpToRoomMessage: (roomId: string, messageId: string) => {
      get().openRoomTab(roomId);
      set((state) => ({
        highlightedRoomMessageByRoom: {
          ...state.highlightedRoomMessageByRoom,
          [roomId]: messageId,
        },
      }));
      setTimeout(() => {
        set((state) => {
          if (state.highlightedRoomMessageByRoom[roomId] !== messageId) return state;
          const next = { ...state.highlightedRoomMessageByRoom };
          delete next[roomId];
          return { highlightedRoomMessageByRoom: next };
        });
      }, 2200);
    },

    openAgentTab: (targetKind: AgentChatTargetKind, targetId: string, sessionId?: string) => {
      const targetKey = `${targetKind}:${targetId}`;
      const { store, activeWorkspaceId } = get();
      if (sessionId) {
        set((state) => ({
          activeAgentSessionByTarget: {
            ...state.activeAgentSessionByTarget,
            [targetKey]: sessionId,
          },
        }));
      } else {
        const latestSession = (store?.agentChatSessions ?? [])
          .filter(
            (s) =>
              (!activeWorkspaceId || s.workspaceId === activeWorkspaceId) &&
              s.targetKey === targetKey
          )
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
        set((state) => ({
          activeAgentSessionByTarget: {
            ...state.activeAgentSessionByTarget,
            [targetKey]: latestSession?.id ?? "",
          },
        }));
      }
      openOrFocusTab({
        id: `agent:${targetKind}:${targetId}`,
        kind: "agent",
        targetKind,
        targetId,
      });
    },

    openBoardTab: () => {
      openOrFocusTab({ id: "board", kind: "board" });
    },

    openFilesTab: () => {
      openOrFocusTab({ id: "files", kind: "files" });
    },

    openRuntimesTab: () => {
      get().openSettingsTab("runtimes");
    },

    openTaskTab: (task: { id: string }) => {
      openOrFocusTab({ id: `task:${task.id}`, kind: "task", taskId: task.id });
    },

    openTaskSessionTab: (task: { id: string }, sessionId: string) => {
      openOrFocusTab({
        id: `task-session:${sessionId}`,
        kind: "task-session",
        taskId: task.id,
        sessionId,
      });
    },

    closeTab: (tabId: string, options?: { force?: boolean }) => {
      set((state) => {
        const idx = state.tabs.findIndex((t) => t.id === tabId);
        if (idx === -1) return state;
        if (state.tabs.length <= 1) {
          if (!options?.force) return state;
          const fallbackTabs = buildInitialTabs();
          const fallbackId = fallbackTabs[0]?.id ?? "kova";
          return {
            tabs: fallbackTabs,
            activeTabId: fallbackId,
            tabHistory: [fallbackId],
            historyIndex: 0,
            lastActiveRoomId:
              state.tabs[0]?.kind === "room" && state.tabs[0].roomId === state.lastActiveRoomId
                ? ""
                : state.lastActiveRoomId,
          };
        }
        const nextTabs = state.tabs.filter((t) => t.id !== tabId);
        if (state.activeTabId !== tabId) {
          return { tabs: nextTabs };
        }
        const fallback = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
        return {
          tabs: nextTabs,
          activeTabId: fallback?.id ?? "",
          lastActiveRoomId: fallback?.kind === "room" ? fallback.roomId : state.lastActiveRoomId,
        };
      });
      if (!get().tabs.some((t) => t.id === tabId)) {
        discardIfEmptyTaskSession(tabId);
      }
    },

    reorderTabs: (sourceTabId: string, targetTabId: string, position: "before" | "after") => {
      set((state) => {
        const sourceIndex = state.tabs.findIndex((t) => t.id === sourceTabId);
        const targetIndex = state.tabs.findIndex((t) => t.id === targetTabId);
        if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) {
          return state;
        }
        const nextTabs = [...state.tabs];
        const [moved] = nextTabs.splice(sourceIndex, 1);
        const updatedTargetIndex = nextTabs.findIndex((t) => t.id === targetTabId);
        if (updatedTargetIndex === -1) return state;
        const insertIndex = position === "before" ? updatedTargetIndex : updatedTargetIndex + 1;
        nextTabs.splice(insertIndex, 0, moved);
        return { tabs: nextTabs };
      });
    },

    goBack: () => {
      const { historyIndex, tabHistory, tabs, activeTabId } = get();
      if (historyIndex <= 0) return;
      let targetIdx = historyIndex - 1;
      while (targetIdx > 0 && !tabs.some((t) => t.id === tabHistory[targetIdx])) {
        targetIdx -= 1;
      }
      const target = tabs.find((t) => t.id === tabHistory[targetIdx]);
      if (!target) return;
      set({
        historyIndex: targetIdx,
        activeTabId: target.id,
        lastActiveRoomId: target.kind === "room" ? target.roomId : get().lastActiveRoomId,
      });
      if (target.kind === "room") {
        void get().markRoomRead(target.roomId);
      }
      if (activeTabId && activeTabId !== target.id) {
        discardIfEmptyTaskSession(activeTabId);
      }
    },

    goForward: () => {
      const { historyIndex, tabHistory, tabs, activeTabId } = get();
      if (historyIndex >= tabHistory.length - 1) return;
      let targetIdx = historyIndex + 1;
      while (
        targetIdx < tabHistory.length - 1 &&
        !tabs.some((t) => t.id === tabHistory[targetIdx])
      ) {
        targetIdx += 1;
      }
      const target = tabs.find((t) => t.id === tabHistory[targetIdx]);
      if (!target) return;
      set({
        historyIndex: targetIdx,
        activeTabId: target.id,
        lastActiveRoomId: target.kind === "room" ? target.roomId : get().lastActiveRoomId,
      });
      if (target.kind === "room") {
        void get().markRoomRead(target.roomId);
      }
      if (activeTabId && activeTabId !== target.id) {
        discardIfEmptyTaskSession(activeTabId);
      }
    },

    toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),

    sendTaskToChat: (task: { roomId: string; code: string; title: string }) => {
      const { store, activeWorkspaceId, lastActiveRoomId } = get();
      const roomExists = store?.rooms.some((r) => r.id === task.roomId);
      const targetRoomId = roomExists
        ? task.roomId
        : lastActiveRoomId || store?.rooms.find((r) => r.workspaceId === activeWorkspaceId)?.id;
      if (!targetRoomId) return;

      set((state) => ({
        draftsByRoom: {
          ...state.draftsByRoom,
          [targetRoomId]: [
            { type: "text", text: `我们来讨论一下任务 ${task.code}「${task.title}」：` },
          ],
        },
      }));
      get().openRoomTab(targetRoomId);
    },

    setTaskViewMode: (mode: "kanban" | "table") => set({ taskViewMode: mode }),
    setTaskScope: (scope: "all" | "room") => set({ taskScope: scope }),
    setTaskSearchQuery: (query: string) => set({ taskSearchQuery: query }),
    toggleTaskFilter: () => set((state) => ({ taskFilterOpen: !state.taskFilterOpen })),
    setTaskPriorityFilter: (priority: "urgent" | "high" | "medium" | "low" | "all") =>
      set({ taskPriorityFilter: priority }),
    openCreateTaskDialog: (
      status: "backlog" | "todo" | "in_progress" | "in_review" | "blocked" = "backlog"
    ) => {
      get().openBoardTab();
      set({ createTaskStatus: status, createTaskOpen: true });
    },
    setCreateTaskOpen: (open: boolean) => set({ createTaskOpen: open }),
    setCreateTaskStatus: (status: "backlog" | "todo" | "in_progress" | "in_review" | "blocked") =>
      set({ createTaskStatus: status }),
  };
}
