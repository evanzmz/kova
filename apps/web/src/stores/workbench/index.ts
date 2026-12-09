"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { createAgentChatSlice } from "./slices/agent-chat-slice";
import { createChatSlice } from "./slices/chat-slice";
import { createInfraSlice } from "./slices/infra-slice";
import { createNavigationSlice } from "./slices/navigation-slice";
import { createRealtimeSlice } from "./slices/realtime-slice";
import { createTasksSlice } from "./slices/tasks-slice";
import type { WorkbenchStoreState } from "./types";

export type {
  CreateTaskInput,
  StreamingDraftState,
  UpdateTaskPatch,
  WorkbenchStoreState,
} from "./types";

export const useWorkbenchStore = create<WorkbenchStoreState>()(
  persist(
    (set, get) => ({
      ...createInfraSlice(set, get),
      ...createNavigationSlice(set, get),
      ...createTasksSlice(set, get),
      ...createChatSlice(set, get),
      ...createAgentChatSlice(set, get),
      ...createRealtimeSlice(set, get),
    }),
    {
      name: "kova-workbench-prefs-v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        persistedUserId: state.persistedUserId,
        activeWorkspaceId: state.activeWorkspaceId,
        lastActiveRoomId: state.lastActiveRoomId,
        tabs: state.tabs,
        activeTabId: state.activeTabId,
        tabHistory: state.tabHistory,
        historyIndex: state.historyIndex,
        taskViewMode: state.taskViewMode,
        taskScope: state.taskScope,
        sidebarOpen: state.sidebarOpen,
        autoReplyAi: state.autoReplyAi,
        secretaryModelByWorkspace: state.secretaryModelByWorkspace,
        executionPrefsByScope: state.executionPrefsByScope,
        enabledConnectorsByWorkspace: state.enabledConnectorsByWorkspace,
      }),
    }
  )
);
