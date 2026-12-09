"use client";

import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  KanbanIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Table2Icon,
  XIcon,
} from "lucide-react";
import { type ReactElement, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { RadioGroupPrimitive, RadioPrimitive } from "@/components/ui/radio-group";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  canDeleteTask as canDeleteTaskByRole,
  canEditTask as canEditTaskByRole,
} from "@kova/protocol";
import { useWorkbenchStore } from "@/stores/workbench-store";
import {
  TASK_PRIORITIES,
  type Room,
  type TaskItem,
  type TaskPriority,
  type TaskStatus,
} from "@/types/workbench";
import { TaskCreateDialog } from "./task-create-dialog";
import { TaskKanbanView } from "./task-kanban-view";
import { TaskTableView } from "./task-table-view";

const PRIORITY_FILTER_ITEMS = [
  { value: "all", label: "全部优先级" },
  ...TASK_PRIORITIES.map((p) => ({ value: p.value, label: p.label })),
];

interface TaskBoardPanelProps {
  tasks: TaskItem[];
  roomsById: Record<string, Room>;
  activeRoomId: string;
  activeRoomName: string;
  defaultAssigneeName: string;
}

export function TaskBoardPanel({
  tasks,
  roomsById,
  activeRoomId,
  activeRoomName,
  defaultAssigneeName,
}: TaskBoardPanelProps): ReactElement {
  const viewMode = useWorkbenchStore((s) => s.taskViewMode);
  const scope = useWorkbenchStore((s) => s.taskScope);
  const searchQuery = useWorkbenchStore((s) => s.taskSearchQuery);
  const showFilter = useWorkbenchStore((s) => s.taskFilterOpen);
  const priorityFilter = useWorkbenchStore((s) => s.taskPriorityFilter);
  const createOpen = useWorkbenchStore((s) => s.createTaskOpen);
  const createStatus = useWorkbenchStore((s) => s.createTaskStatus);
  const allTaskSessions = useWorkbenchStore((s) => s.store?.taskSessions);
  const currentUser = useWorkbenchStore((s) => s.currentUser);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const rawWorkspaceMembers = useWorkbenchStore(
    (s) => s.store?.membersByWorkspace?.[activeWorkspaceId]
  );
  const workspaceMembers = useMemo(() => rawWorkspaceMembers ?? [], [rawWorkspaceMembers]);
  const rolesByWorkspace = useWorkbenchStore((s) => s.store?.rolesByWorkspace);
  const currentRole = rolesByWorkspace?.[activeWorkspaceId] ?? "member";
  const canEditTask = (task: TaskItem): boolean =>
    canEditTaskByRole(currentRole, task, currentUser);
  const canDeleteTask = (task: TaskItem): boolean =>
    canDeleteTaskByRole(currentRole, task, currentUser?.id);
  const workspaceRooms = useMemo(() => Object.values(roomsById), [roomsById]);

  const setViewMode = useWorkbenchStore((s) => s.setTaskViewMode);
  const setScope = useWorkbenchStore((s) => s.setTaskScope);
  const setSearchQuery = useWorkbenchStore((s) => s.setTaskSearchQuery);
  const toggleFilter = useWorkbenchStore((s) => s.toggleTaskFilter);
  const setPriorityFilter = useWorkbenchStore((s) => s.setTaskPriorityFilter);
  const openCreateDialog = useWorkbenchStore((s) => s.openCreateTaskDialog);
  const setCreateOpen = useWorkbenchStore((s) => s.setCreateTaskOpen);
  const setCreateStatus = useWorkbenchStore((s) => s.setCreateTaskStatus);

  const openTaskTab = useWorkbenchStore((s) => s.openTaskTab);
  const startTaskSession = useWorkbenchStore((s) => s.startTaskSession);
  const createTask = useWorkbenchStore((s) => s.createTask);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const deleteTask = useWorkbenchStore((s) => s.deleteTask);
  const reorderTasks = useWorkbenchStore((s) => s.reorderTasks);

  const sessionCountByTaskId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const session of allTaskSessions ?? []) {
      counts[session.taskId] = (counts[session.taskId] ?? 0) + 1;
    }
    return counts;
  }, [allTaskSessions]);

  const effectiveScope = scope === "room" && activeRoomId ? "room" : "all";

  const filteredTasks = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (effectiveScope === "room" && task.roomId !== activeRoomId) return false;
      const priority = task.priority ?? "medium";
      if (priorityFilter !== "all" && priority !== priorityFilter) return false;
      if (!keyword) return true;
      return (
        task.title.toLowerCase().includes(keyword) ||
        task.code.toLowerCase().includes(keyword) ||
        task.assigneeName.toLowerCase().includes(keyword)
      );
    });
  }, [tasks, effectiveScope, activeRoomId, priorityFilter, searchQuery]);

  const tasksByStatus = useMemo(() => {
    const grouped: Record<TaskStatus, TaskItem[]> = {
      backlog: [],
      todo: [],
      in_progress: [],
      in_review: [],
      blocked: [],
    };
    for (const task of filteredTasks) {
      grouped[task.status].push(task);
    }
    return grouped;
  }, [filteredTasks]);

  const hasActiveFilter = Boolean(searchQuery.trim() || priorityFilter !== "all");
  const activeCount = tasksByStatus.in_progress.length + tasksByStatus.in_review.length;

  return (
    <section aria-label="任务看板" className="flex h-full min-w-0 flex-1 flex-col bg-background">
      {/* Top Toolbar */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  className="h-8 gap-1.5 px-2 text-sm font-medium text-foreground"
                />
              }
            >
              <ClipboardCheckIcon aria-hidden="true" className="size-4 text-foreground/80" />
              <span>{effectiveScope === "all" ? "全部任务" : `当前群聊 · ${activeRoomName}`}</span>
              <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup align="start" className="w-52">
              <MenuItem closeOnClick onClick={() => setScope("all")}>
                <span className="flex-1">全部任务（当前工作区）</span>
                {effectiveScope === "all" && <CheckIcon aria-hidden="true" className="size-3.5" />}
              </MenuItem>
              {activeRoomId && (
                <MenuItem closeOnClick onClick={() => setScope("room")}>
                  <span className="flex-1 truncate">仅当前群聊</span>
                  {effectiveScope === "room" && (
                    <CheckIcon aria-hidden="true" className="size-3.5" />
                  )}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>

          <Button
            type="button"
            variant={showFilter || hasActiveFilter ? "secondary" : "ghost"}
            size="xs"
            className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={toggleFilter}
          >
            <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" />
            <span className="hidden sm:inline">筛选</span>
            {hasActiveFilter && (
              <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            )}
          </Button>

          <div className="hidden items-center gap-2 border-l ps-3 text-xs text-muted-foreground lg:flex">
            <span>共 {filteredTasks.length} 项</span>
            {activeCount > 0 && (
              <>
                <span className="text-border">·</span>
                <span className="text-amber-600 dark:text-amber-400">推进中 {activeCount}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <SegmentedControl
            aria-label="任务视图模式"
            size="sm"
            render={
              <RadioGroupPrimitive
                value={viewMode}
                onValueChange={(value) => {
                  if (value === "kanban" || value === "table") {
                    setViewMode(value);
                  }
                }}
              />
            }
          >
            <SegmentedControlItem render={<RadioPrimitive.Root value="kanban" />}>
              <KanbanIcon aria-hidden="true" className="size-3.5" />
              看板
            </SegmentedControlItem>
            <SegmentedControlItem render={<RadioPrimitive.Root value="table" />}>
              <Table2Icon aria-hidden="true" className="size-3.5" />
              表格
            </SegmentedControlItem>
          </SegmentedControl>

          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() => openCreateDialog("backlog")}
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            新建任务
          </Button>
        </div>
      </div>

      {/* Inline Filter Bar */}
      {showFilter && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/25 px-4 py-2">
          <SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            size="sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="按标题、编号（如 MIZ-1）或负责人筛选..."
            className="h-7 min-w-[200px] flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
            autoFocus
          />

          <Select
            items={PRIORITY_FILTER_ITEMS}
            value={priorityFilter}
            onValueChange={(value) => {
              if (value) setPriorityFilter(value as TaskPriority | "all");
            }}
          >
            <SelectTrigger size="sm" className="h-7 w-28 bg-background text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {PRIORITY_FILTER_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>

          {hasActiveFilter && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="清除筛选"
              onClick={() => {
                setSearchQuery("");
                setPriorityFilter("all");
              }}
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </div>
      )}

      {/* Active View */}
      {viewMode === "kanban" ? (
        <TaskKanbanView
          tasks={tasks}
          tasksByStatus={tasksByStatus}
          roomsById={roomsById}
          sessionCountByTaskId={sessionCountByTaskId}
          onOpenCreate={openCreateDialog}
          onOpenTask={openTaskTab}
          onStartTaskSession={(task) => void startTaskSession(task)}
          canEditTask={canEditTask}
          onMoveTaskStatus={(taskId, status) => void updateTask(taskId, { status })}
          canDeleteTask={canDeleteTask}
          onDeleteTask={(taskId) => void deleteTask(taskId)}
        />
      ) : (
        <TaskTableView
          tasks={filteredTasks}
          roomsById={roomsById}
          sessionCountByTaskId={sessionCountByTaskId}
          onOpenTask={openTaskTab}
          onStartTaskSession={(task) => void startTaskSession(task)}
          canEditTask={canEditTask}
          onUpdateTask={(taskId, patch) => void updateTask(taskId, patch)}
          canDeleteTask={canDeleteTask}
          onDeleteTask={(taskId) => void deleteTask(taskId)}
          onReorderTasks={(src, target, pos) => void reorderTasks(src, target, pos)}
        />
      )}

      <TaskCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        status={createStatus}
        onStatusChange={setCreateStatus}
        defaultAssigneeName={defaultAssigneeName}
        currentUserId={currentUser?.id}
        workspaceMembers={workspaceMembers}
        rooms={workspaceRooms}
        defaultRoomId={effectiveScope === "room" ? activeRoomId : ""}
        onCreateTask={createTask}
      />
    </section>
  );
}
