"use client";

import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FolderOpenIcon,
  GripVerticalIcon,
  HashIcon,
  MessageSquareTextIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { type DragEvent, type ReactElement, useState } from "react";
import { Button } from "@/components/ui/button";
import { Frame } from "@/components/ui/frame";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRelativeUpdate } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import {
  TASK_COLUMNS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type Room,
  type TaskItem,
  type TaskPriority,
  type TaskStatus,
} from "@/types/workbench";
import { TaskPriorityIcon } from "./task-priority-badge";
import { TaskStatusIcon } from "./task-status-icon";

const TABLE_ROW_DRAG_MIME = "application/x-kova-table-row";

const STATUS_PILL_STYLE: Record<TaskStatus, string> = {
  backlog:
    "border-zinc-500/20 bg-zinc-500/[0.07] text-zinc-600 hover:border-zinc-500/35 hover:bg-zinc-500/[0.12] dark:text-zinc-300",
  todo: "border-slate-500/25 bg-slate-500/[0.08] text-slate-700 hover:border-slate-500/40 hover:bg-slate-500/[0.13] dark:text-slate-200",
  in_progress:
    "border-amber-500/30 bg-amber-500/[0.10] text-amber-700 hover:border-amber-500/45 hover:bg-amber-500/[0.16] dark:text-amber-300",
  in_review:
    "border-emerald-500/30 bg-emerald-500/[0.10] text-emerald-700 hover:border-emerald-500/45 hover:bg-emerald-500/[0.16] dark:text-emerald-300",
  blocked:
    "border-rose-500/30 bg-rose-500/[0.10] text-rose-700 hover:border-rose-500/45 hover:bg-rose-500/[0.16] dark:text-rose-300",
};

const PRIORITY_PILL_STYLE: Record<TaskPriority, string> = {
  urgent:
    "border-rose-500/30 bg-rose-500/[0.10] text-rose-700 hover:border-rose-500/45 hover:bg-rose-500/[0.16] dark:text-rose-300",
  high: "border-amber-500/30 bg-amber-500/[0.10] text-amber-700 hover:border-amber-500/45 hover:bg-amber-500/[0.16] dark:text-amber-300",
  medium:
    "border-sky-500/25 bg-sky-500/[0.08] text-sky-700 hover:border-sky-500/40 hover:bg-sky-500/[0.14] dark:text-sky-300",
  low: "border-border/80 bg-muted/60 text-muted-foreground hover:border-foreground/25 hover:bg-muted",
};

interface TaskTableViewProps {
  tasks: TaskItem[];
  roomsById: Record<string, Room>;
  sessionCountByTaskId: Record<string, number>;
  onOpenTask: (task: TaskItem) => void;
  onStartTaskSession: (task: TaskItem) => void;
  canEditTask?: (task: TaskItem) => boolean;
  onUpdateTask: (taskId: string, patch: { status?: TaskStatus; priority?: TaskPriority }) => void;
  canDeleteTask?: (task: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
  onReorderTasks: (
    sourceTaskId: string,
    targetTaskId: string,
    position: "before" | "after"
  ) => void;
}

export function TaskTableView({
  tasks,
  roomsById,
  sessionCountByTaskId,
  onOpenTask,
  onStartTaskSession,
  canEditTask,
  onUpdateTask,
  canDeleteTask,
  onDeleteTask,
  onReorderTasks,
}: TaskTableViewProps): ReactElement {
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);
  const [rowDropIndicator, setRowDropIndicator] = useState<{
    taskId: string;
    position: "before" | "after";
  } | null>(null);

  const handleRowDragStart = (event: DragEvent<HTMLTableRowElement>, task: TaskItem): void => {
    if (canEditTask && !canEditTask(task)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(TABLE_ROW_DRAG_MIME, task.id);
    event.dataTransfer.setData("text/plain", task.id);
    event.dataTransfer.effectAllowed = "move";
    setDraggingRowId(task.id);
  };

  const handleRowDragOver = (event: DragEvent<HTMLTableRowElement>, targetTaskId: string): void => {
    if (!draggingRowId && !event.dataTransfer.types.includes(TABLE_ROW_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (draggingRowId === targetTaskId) {
      setRowDropIndicator(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientY - rect.top < rect.height / 2 ? "before" : "after";
    setRowDropIndicator((prev) =>
      prev?.taskId === targetTaskId && prev.position === position
        ? prev
        : { taskId: targetTaskId, position }
    );
  };

  const handleRowDrop = (event: DragEvent<HTMLTableRowElement>, targetTaskId: string): void => {
    event.preventDefault();
    const sourceTaskId = event.dataTransfer.getData(TABLE_ROW_DRAG_MIME) || draggingRowId;
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientY - rect.top < rect.height / 2 ? "before" : "after";
    setDraggingRowId(null);
    setRowDropIndicator(null);
    if (!sourceTaskId || sourceTaskId === targetTaskId) return;
    onReorderTasks(sourceTaskId, targetTaskId, position);
  };

  const handleRowDragEnd = (): void => {
    setDraggingRowId(null);
    setRowDropIndicator(null);
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      <Frame>
        <Table variant="card">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[34px] px-2" aria-label="拖拽排序" />
              <TableHead className="w-[74px]">编号</TableHead>
              <TableHead>任务</TableHead>
              <TableHead className="w-[118px]">状态</TableHead>
              <TableHead className="w-[96px]">优先级</TableHead>
              <TableHead className="w-[110px]">负责人</TableHead>
              <TableHead className="w-[112px]">截止时间</TableHead>
              <TableHead className="w-[168px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tasks.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-32 text-center text-xs text-muted-foreground">
                  暂无匹配任务
                </TableCell>
              </TableRow>
            ) : (
              tasks.map((task) => {
                const roomName = roomsById[task.roomId]?.name;
                const priority = task.priority ?? "medium";
                const commentsCount = task.comments?.length ?? 0;
                const sessionsCount = sessionCountByTaskId[task.id] ?? 0;
                const assetsCount = task.assets?.length ?? 0;
                const isDragging = draggingRowId === task.id;
                const editable = canEditTask ? canEditTask(task) : true;
                const showDropBefore =
                  rowDropIndicator?.taskId === task.id && rowDropIndicator.position === "before";
                const showDropAfter =
                  rowDropIndicator?.taskId === task.id && rowDropIndicator.position === "after";

                return (
                  <TableRow
                    key={task.id}
                    draggable={editable}
                    onDragStart={(event) => handleRowDragStart(event, task)}
                    onDragOver={(event) => handleRowDragOver(event, task.id)}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setRowDropIndicator((prev) => (prev?.taskId === task.id ? null : prev));
                      }
                    }}
                    onDrop={(event) => handleRowDrop(event, task.id)}
                    onDragEnd={handleRowDragEnd}
                    onClick={() => onOpenTask(task)}
                    className={cn(
                      "group cursor-pointer transition-opacity",
                      isDragging && "opacity-40",
                      showDropBefore && "[&>td]:shadow-[inset_0_2px_0_0_var(--color-foreground)]",
                      showDropAfter && "[&>td]:shadow-[inset_0_-2px_0_0_var(--color-foreground)]"
                    )}
                  >
                    <TableCell
                      className={cn(
                        "w-[34px] px-2 text-muted-foreground/50",
                        editable &&
                          "cursor-grab group-hover:text-muted-foreground active:cursor-grabbing"
                      )}
                      title={editable ? "拖拽调整任务上下顺序" : "仅创建人、负责人或管理员可调整"}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {editable && <GripVerticalIcon aria-hidden="true" className="size-3.5" />}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {task.code}
                    </TableCell>
                    <TableCell className="max-w-[360px]">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          draggable={false}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenTask(task);
                          }}
                          className="truncate text-left text-sm font-medium text-foreground hover:text-primary"
                        >
                          {task.title}
                        </button>
                        {roomName && (
                          <span className="hidden shrink-0 items-center gap-0.5 rounded bg-muted/75 px-1.5 py-0.5 text-[11px] text-muted-foreground xl:inline-flex">
                            <HashIcon aria-hidden="true" className="size-2.5" />
                            {roomName}
                          </span>
                        )}
                        {sessionsCount > 0 && (
                          <span
                            title={`${sessionsCount} 个历史会话`}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                          >
                            <PlayIcon aria-hidden="true" className="size-2.5 fill-current" />
                            {sessionsCount}
                          </span>
                        )}
                        {assetsCount > 0 && (
                          <span
                            title={`${assetsCount} 个产出资产`}
                            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground"
                          >
                            <FolderOpenIcon aria-hidden="true" className="size-3" />
                            {assetsCount}
                          </span>
                        )}
                        {commentsCount > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                            <MessageSquareTextIcon aria-hidden="true" className="size-3" />
                            {commentsCount}
                          </span>
                        )}
                      </div>
                      {task.description && (
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {task.description}
                        </div>
                      )}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {editable ? (
                        <Menu>
                          <MenuTrigger
                            render={
                              <button
                                type="button"
                                aria-label={`状态：${TASK_STATUS_LABEL[task.status]}`}
                                title="点击切换状态"
                                onClick={(e) => e.stopPropagation()}
                                className={cn(
                                  "group/pill inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                                  STATUS_PILL_STYLE[task.status]
                                )}
                              />
                            }
                          >
                            <TaskStatusIcon status={task.status} className="size-3.5" />
                            <span>{TASK_STATUS_LABEL[task.status]}</span>
                            <ChevronDownIcon
                              aria-hidden="true"
                              className="size-3 opacity-45 transition-opacity group-hover/pill:opacity-85"
                            />
                          </MenuTrigger>
                          <MenuPopup
                            align="start"
                            className="w-36"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {TASK_COLUMNS.map((col) => (
                              <MenuItem
                                key={col.status}
                                closeOnClick
                                onClick={() => {
                                  if (col.status !== task.status) {
                                    onUpdateTask(task.id, { status: col.status });
                                  }
                                }}
                              >
                                <TaskStatusIcon status={col.status} className="size-3.5" />
                                <span className="flex-1">{col.label}</span>
                                {task.status === col.status && (
                                  <CheckIcon
                                    aria-hidden="true"
                                    className="size-3.5 text-foreground"
                                  />
                                )}
                              </MenuItem>
                            ))}
                          </MenuPopup>
                        </Menu>
                      ) : (
                        <span
                          title="仅创建人、负责人或管理员可修改状态"
                          className={cn(
                            "inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium opacity-85",
                            STATUS_PILL_STYLE[task.status]
                          )}
                        >
                          <TaskStatusIcon status={task.status} className="size-3.5" />
                          <span>{TASK_STATUS_LABEL[task.status]}</span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {editable ? (
                        <Menu>
                          <MenuTrigger
                            render={
                              <button
                                type="button"
                                aria-label={`优先级：${TASK_PRIORITY_LABEL[priority]}`}
                                title="点击切换优先级"
                                onClick={(e) => e.stopPropagation()}
                                className={cn(
                                  "group/pill inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                                  PRIORITY_PILL_STYLE[priority]
                                )}
                              />
                            }
                          >
                            <TaskPriorityIcon priority={priority} className="size-3.5" />
                            <span>{TASK_PRIORITY_LABEL[priority]}</span>
                            <ChevronDownIcon
                              aria-hidden="true"
                              className="size-3 opacity-45 transition-opacity group-hover/pill:opacity-85"
                            />
                          </MenuTrigger>
                          <MenuPopup
                            align="start"
                            className="w-32"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {TASK_PRIORITIES.map((item) => (
                              <MenuItem
                                key={item.value}
                                closeOnClick
                                onClick={() => {
                                  if (item.value !== priority) {
                                    onUpdateTask(task.id, { priority: item.value });
                                  }
                                }}
                              >
                                <TaskPriorityIcon priority={item.value} className="size-3.5" />
                                <span className="flex-1">{item.label}</span>
                                {priority === item.value && (
                                  <CheckIcon
                                    aria-hidden="true"
                                    className="size-3.5 text-foreground"
                                  />
                                )}
                              </MenuItem>
                            ))}
                          </MenuPopup>
                        </Menu>
                      ) : (
                        <span
                          title="仅创建人、负责人或管理员可修改优先级"
                          className={cn(
                            "inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium opacity-85",
                            PRIORITY_PILL_STYLE[priority]
                          )}
                        >
                          <TaskPriorityIcon priority={priority} className="size-3.5" />
                          <span>{TASK_PRIORITY_LABEL[priority]}</span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium text-muted-foreground">
                          {task.assigneeInitial}
                        </span>
                        <span className="truncate text-xs text-foreground/85">
                          {task.assigneeName}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {task.dueDate ? (
                        <span className="inline-flex items-center gap-1 text-foreground/85">
                          <CalendarIcon
                            aria-hidden="true"
                            className="size-3 text-muted-foreground"
                          />
                          {task.dueDate}
                        </span>
                      ) : (
                        <span className="text-muted-foreground/50">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <span className="hidden text-[11px] text-muted-foreground xl:inline">
                          {formatRelativeUpdate(task.updatedAt).replace(/^更新于\s*/, "")}
                        </span>
                        {task.status === "todo" && (
                          <button
                            type="button"
                            draggable={false}
                            aria-label={`执行任务 ${task.code}`}
                            title="开始执行任务"
                            onClick={() => onStartTaskSession(task)}
                            className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/90 px-2 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80"
                          >
                            <PlayIcon aria-hidden="true" className="size-2.5 fill-current" />
                            <span>执行</span>
                          </button>
                        )}
                        {(canDeleteTask ? canDeleteTask(task) : true) && (
                          <Menu>
                            <MenuTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="更多操作"
                                  draggable={false}
                                  className="size-6 text-muted-foreground"
                                />
                              }
                            >
                              <EllipsisIcon aria-hidden="true" className="size-3.5" />
                            </MenuTrigger>
                            <MenuPopup align="end" className="w-32">
                              <MenuItem
                                closeOnClick
                                variant="destructive"
                                onClick={() => onDeleteTask(task.id)}
                              >
                                <Trash2Icon aria-hidden="true" className="size-3.5" />
                                删除任务
                              </MenuItem>
                            </MenuPopup>
                          </Menu>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Frame>
      {tasks.length > 1 && (
        <p className="mt-2 px-1 text-[11px] text-muted-foreground">
          提示：按住表格行或左侧把手上下拖拽可调整任务顺序，排序会自动同步到工作区。
        </p>
      )}
    </div>
  );
}
