import type {
  TaskAsset,
  TaskAssetKind,
  TaskComment,
  TaskItem,
  TaskSession,
} from "@/types/workbench";
import { activeTaskSessionAbortControllers } from "../sse-client";
import type { CreateTaskInput, UpdateTaskPatch, WorkbenchGet, WorkbenchSet } from "../types";

export function createTasksSlice(set: WorkbenchSet, get: WorkbenchGet) {
  return {
    createTask: async (input: CreateTaskInput): Promise<TaskItem | null> => {
      const { store, activeWorkspaceId, lastActiveRoomId } = get();
      if (!store) return null;
      const wsId = activeWorkspaceId || store.workspaces[0]?.id;
      if (!wsId) return null;
      const wsRooms = store.rooms.filter((r) => r.workspaceId === wsId);
      const roomId =
        (input.roomId && wsRooms.some((r) => r.id === input.roomId)
          ? input.roomId
          : lastActiveRoomId && wsRooms.some((r) => r.id === lastActiveRoomId)
            ? lastActiveRoomId
            : wsRooms[0]?.id) ?? "";

      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: wsId,
          ...input,
          roomId,
        }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { task: TaskItem };
      set((state) => {
        if (!state.store) return state;
        const exists = state.store.tasks.some((t) => t.id === data.task.id);
        return {
          store: {
            ...state.store,
            tasks: exists
              ? state.store.tasks.map((t) => (t.id === data.task.id ? data.task : t))
              : [data.task, ...state.store.tasks],
          },
        };
      });
      return data.task;
    },

    updateTask: async (taskId: string, patch: UpdateTaskPatch): Promise<void> => {
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((task) =>
              task.id === taskId
                ? {
                    ...task,
                    ...patch,
                    dueDate:
                      patch.dueDate !== undefined
                        ? patch.dueDate.trim() || undefined
                        : task.dueDate,
                    assigneeInitial: patch.assigneeName
                      ? patch.assigneeName.charAt(0).toUpperCase()
                      : task.assigneeInitial,
                    updatedAt: new Date().toISOString(),
                  }
                : task
            ),
          },
        };
      });

      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        await get().fetchState(false);
        return;
      }
      const data = (await response.json()) as { task: TaskItem };
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((task) => (task.id === taskId ? data.task : task)),
          },
        };
      });
    },

    deleteTask: async (taskId: string): Promise<void> => {
      const sessionsToRemove = (get().store?.taskSessions ?? []).filter((s) => s.taskId === taskId);
      for (const session of sessionsToRemove) {
        activeTaskSessionAbortControllers.get(session.id)?.abort();
        get().closeTab(`task-session:${session.id}`);
      }
      get().closeTab(`task:${taskId}`);
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.filter((task) => task.id !== taskId),
            taskSessions: (state.store.taskSessions ?? []).filter((s) => s.taskId !== taskId),
          },
        };
      });
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        await get().fetchState(false);
      }
    },

    reorderTasks: async (
      sourceTaskId: string,
      targetTaskId: string,
      position: "before" | "after"
    ): Promise<void> => {
      const { store, activeWorkspaceId } = get();
      if (!store || !activeWorkspaceId || sourceTaskId === targetTaskId) return;

      const wsTasks = store.tasks.filter((t) => t.workspaceId === activeWorkspaceId);
      const otherTasks = store.tasks.filter((t) => t.workspaceId !== activeWorkspaceId);

      const sourceIndex = wsTasks.findIndex((t) => t.id === sourceTaskId);
      const targetIndex = wsTasks.findIndex((t) => t.id === targetTaskId);
      if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return;

      const nextWsTasks = [...wsTasks];
      const [moved] = nextWsTasks.splice(sourceIndex, 1);
      const updatedTargetIndex = nextWsTasks.findIndex((t) => t.id === targetTaskId);
      if (updatedTargetIndex === -1) return;
      const insertIndex = position === "before" ? updatedTargetIndex : updatedTargetIndex + 1;
      nextWsTasks.splice(insertIndex, 0, moved);

      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: [...nextWsTasks, ...otherTasks],
          },
        };
      });

      const response = await fetch("/api/tasks/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: activeWorkspaceId,
          orderedTaskIds: nextWsTasks.map((t) => t.id),
        }),
      });
      if (!response.ok) {
        await get().fetchState(false);
      }
    },

    addTaskComment: async (taskId: string, content: string): Promise<TaskComment | null> => {
      const trimmed = content.trim();
      if (!trimmed) return null;
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: trimmed }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { task: TaskItem; comment: TaskComment };
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((task) => (task.id === taskId ? data.task : task)),
          },
        };
      });
      return data.comment;
    },

    startTaskSession: async (task: TaskItem): Promise<void> => {
      const existingSessions = (get().store?.taskSessions ?? [])
        .filter((s) => s.taskId === task.id)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

      if (existingSessions.length > 0) {
        const latest = existingSessions[0];
        get().openTaskSessionTab(task, latest.id);
        if (task.status === "backlog" || task.status === "todo") {
          void get().updateTask(task.id, { status: "in_progress" });
        }
        return;
      }

      await get().createAndOpenTaskSession(task, { autoTransitionStatus: true });
    },

    createAndOpenTaskSession: async (
      task: TaskItem,
      options?: { title?: string; autoTransitionStatus?: boolean }
    ): Promise<TaskSession | null> => {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: options?.title,
          autoTransitionStatus: options?.autoTransitionStatus ?? false,
        }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { session: TaskSession; task: TaskItem };

      set((state) => {
        if (!state.store) return state;
        const prevSessions = state.store.taskSessions ?? [];
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((item) => (item.id === data.task.id ? data.task : item)),
            taskSessions: prevSessions.some((s) => s.id === data.session.id)
              ? prevSessions
              : [data.session, ...prevSessions],
          },
        };
      });

      get().openTaskSessionTab(data.task, data.session.id);
      return data.session;
    },

    addTaskAsset: async (
      taskId: string,
      input: {
        sessionId?: string;
        kind: TaskAssetKind;
        title: string;
        pathOrUrl?: string;
        content?: string;
        sourceTool?: string;
      }
    ): Promise<TaskAsset | null> => {
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { task: TaskItem; asset: TaskAsset };
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((item) => (item.id === taskId ? data.task : item)),
          },
        };
      });
      return data.asset;
    },

    deleteTaskAsset: async (taskId: string, assetId: string): Promise<void> => {
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((item) =>
              item.id === taskId
                ? { ...item, assets: (item.assets ?? []).filter((a) => a.id !== assetId) }
                : item
            ),
          },
        };
      });
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(taskId)}/assets/${encodeURIComponent(assetId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        await get().fetchState(false);
        return;
      }
      const data = (await response.json()) as { task: TaskItem };
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            tasks: state.store.tasks.map((item) => (item.id === taskId ? data.task : item)),
          },
        };
      });
    },

    updateTaskSessionRuntime: async (
      sessionId: string,
      runtimeId: string | null
    ): Promise<void> => {
      set((state) => {
        if (!state.store) return state;
        return {
          store: {
            ...state.store,
            taskSessions: (state.store.taskSessions ?? []).map((s) =>
              s.id === sessionId
                ? { ...s, runtimeId: runtimeId ?? undefined, externalSessionId: undefined }
                : s
            ),
          },
        };
      });
      const response = await fetch(`/api/task-sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runtimeId }),
      });
      if (response.ok) {
        const data = (await response.json()) as { session?: TaskSession };
        if (data.session) {
          set((state) => {
            if (!state.store) return state;
            return {
              store: {
                ...state.store,
                taskSessions: (state.store.taskSessions ?? []).map((s) =>
                  s.id === sessionId ? data.session! : s
                ),
              },
            };
          });
        }
      }
    },
  };
}
