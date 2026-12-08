"use client";

import {
  CalendarIcon,
  EllipsisIcon,
  FolderOpenIcon,
  GripVerticalIcon,
  HashIcon,
  MessageSquareTextIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type DragEvent, type MouseEvent, type ReactElement, useState } from "react";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { formatRelativeUpdate } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import { TASK_COLUMNS, type Room, type TaskItem, type TaskStatus } from "@/types/workbench";
import { TaskPriorityTooltipIcon } from "./task-priority-badge";
import { TaskStatusIcon } from "./task-status-icon";

const TASK_DRAG_MIME = "application/x-kova-task";

interface TaskKanbanViewProps {
  tasks: TaskItem[];
  tasksByStatus: Record<TaskStatus, TaskItem[]>;
  roomsById: Record<string, Room>;
  sessionCountByTaskId: Record<string, number>;
  onOpenCreate: (status: TaskStatus) => void;
  onOpenTask: (task: TaskItem) => void;
  onStartTaskSession: (task: TaskItem) => void;
  canEditTask?: (task: TaskItem) => boolean;
  onMoveTaskStatus: (taskId: string, status: TaskStatus) => void;
  canDeleteTask?: (task: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
}

export function TaskKanbanView({
  tasks,
  tasksByStatus,
  roomsById,
  sessionCountByTaskId,
  onOpenCreate,
  onOpenTask,
  onStartTaskSession,
  canEditTask,
  onMoveTaskStatus,
  canDeleteTask,
  onDeleteTask,
}: TaskKanbanViewProps): ReactElement {
  const [dragOverStatus, setDragOverStatus] = useState<TaskStatus | null>(null);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);

  const handleCardDragStart = (event: DragEvent<HTMLElement>, task: TaskItem): void => {
    if (canEditTask && !canEditTask(task)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(TASK_DRAG_MIME, task.id);
    event.dataTransfer.setData("text/plain", task.id);
    event.dataTransfer.effectAllowed = "move";
    setDraggingTaskId(task.id);
  };

  const handleCardDragEnd = (): void => {
    setDraggingTaskId(null);
    setDragOverStatus(null);
  };

  const handleColumnDrop = (event: DragEvent<HTMLDivElement>, targetStatus: TaskStatus): void => {
    event.preventDefault();
    const taskId = event.dataTransfer.getData(TASK_DRAG_MIME) || draggingTaskId;
    setDragOverStatus(null);
    setDraggingTaskId(null);
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.status === targetStatus) return;
    if (canEditTask && !canEditTask(task)) return;
    onMoveTaskStatus(taskId, targetStatus);
  };

  const handleCardSurfaceClick = (event: MouseEvent<HTMLElement>, task: TaskItem): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-card-action]")) return;
    onOpenTask(task);
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto p-3.5">
      <div className="grid min-w-[880px] grid-cols-5 items-start gap-2.5">
        {TASK_COLUMNS.map((column) => {
          const items = tasksByStatus[column.status];
          const isDropTarget = dragOverStatus === column.status;

          return (
            <div
              key={column.status}
              onDragOver={(event) => {
                if (!draggingTaskId && !event.dataTransfer.types.includes(TASK_DRAG_MIME)) return;
                event.preventDefault();
                if (dragOverStatus !== column.status) {
                  setDragOverStatus(column.status);
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragOverStatus((prev) => (prev === column.status ? null : prev));
                }
              }}
              onDrop={(event) => handleColumnDrop(event, column.status)}
              className={cn(
                "flex min-w-0 flex-col rounded-xl border border-border/55 bg-muted/45 p-2 transition-colors",
                isDropTarget && "border-ring/50 bg-accent/65 ring-1 ring-ring/35"
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-1 px-1 pt-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <TaskStatusIcon status={column.status} className="size-3.5" />
                  <span className="truncate text-[12.5px] font-medium text-foreground">
                    {column.label}
                  </span>
                  <span className="rounded-md bg-background/90 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                    {items.length}
                  </span>
                </div>

                <div className="flex shrink-0 items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`在${column.label}新建任务`}
                    title={`在${column.label}新建任务`}
                    className="size-6 text-muted-foreground hover:text-foreground"
                    onClick={() => onOpenCreate(column.status)}
                  >
                    <PlusIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {items.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => onOpenCreate(column.status)}
                    className={cn(
                      "group flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/70 bg-background/45 px-2 py-7 text-center transition-colors hover:border-border hover:bg-background/80",
                      isDropTarget && "border-ring bg-background/90"
                    )}
                  >
                    <span className="text-xs text-muted-foreground">
                      {isDropTarget ? "松开移入此列" : "暂无任务"}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground/75 group-hover:text-foreground">
                      <PlusIcon aria-hidden="true" className="size-3" />
                      添加
                    </span>
                  </button>
                ) : (
                  items.map((task) => {
                    const priority = task.priority ?? "medium";
                    const commentsCount = task.comments?.length ?? 0;
                    const sessionsCount = sessionCountByTaskId[task.id] ?? 0;
                    const assetsCount = task.assets?.length ?? 0;
                    const roomName = roomsById[task.roomId]?.name;
                    const editable = canEditTask ? canEditTask(task) : true;

                    return (
                      <article
                        key={task.id}
                        draggable={editable}
                        onDragStart={(event) => handleCardDragStart(event, task)}
                        onDragEnd={handleCardDragEnd}
                        onClick={(event) => handleCardSurfaceClick(event, task)}
                        className={cn(
                          "group cursor-pointer rounded-xl border border-border/80 bg-card p-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-foreground/20 hover:shadow-xs",
                          draggingTaskId === task.id && "opacity-45"
                        )}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {editable && (
                              <GripVerticalIcon
                                aria-hidden="true"
                                className="size-3 shrink-0 text-muted-foreground/45 opacity-0 transition-opacity group-hover:opacity-100"
                              />
                            )}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {task.code}
                            </span>
                            <span data-card-action className="inline-flex">
                              <TaskPriorityTooltipIcon priority={priority} />
                            </span>
                          </div>

                          <div data-card-action className="flex shrink-0 items-center gap-0.5">
                            {task.status === "todo" && (
                              <button
                                type="button"
                                draggable={false}
                                aria-label={`执行任务 ${task.code}`}
                                title="开始执行任务"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onStartTaskSession(task);
                                }}
                                className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/90 px-1.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80"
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
                                      className="size-6 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 data-popup-open:opacity-100"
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
                        </div>

                        <button
                          type="button"
                          draggable={false}
                          onClick={() => onOpenTask(task)}
                          className="line-clamp-2 w-full text-left text-[13px] leading-snug font-medium text-foreground transition-colors hover:text-primary"
                        >
                          {task.title}
                        </button>

                        {task.description && (
                          <p className="mt-1 line-clamp-1 text-[11.5px] text-muted-foreground">
                            {task.description}
                          </p>
                        )}

                        {(task.dueDate ||
                          commentsCount > 0 ||
                          sessionsCount > 0 ||
                          assetsCount > 0 ||
                          roomName) && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                            {roomName && (
                              <span className="inline-flex max-w-[110px] items-center gap-0.5 rounded bg-muted/70 px-1.5 py-0.5">
                                <HashIcon aria-hidden="true" className="size-2.5 shrink-0" />
                                <span className="truncate">{roomName}</span>
                              </span>
                            )}
                            {task.dueDate && (
                              <span className="inline-flex items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5">
                                <CalendarIcon aria-hidden="true" className="size-2.5" />
                                {task.dueDate}
                              </span>
                            )}
                            {sessionsCount > 0 && (
                              <span
                                title={`${sessionsCount} 个历史会话`}
                                className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300"
                              >
                                <PlayIcon aria-hidden="true" className="size-2.5 fill-current" />
                                {sessionsCount}
                              </span>
                            )}
                            {assetsCount > 0 && (
                              <span
                                title={`${assetsCount} 个产出资产`}
                                className="inline-flex items-center gap-0.5 rounded bg-muted/70 px-1.5 py-0.5"
                              >
                                <FolderOpenIcon aria-hidden="true" className="size-2.5" />
                                {assetsCount}
                              </span>
                            )}
                            {commentsCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-muted/70 px-1.5 py-0.5">
                                <MessageSquareTextIcon aria-hidden="true" className="size-2.5" />
                                {commentsCount}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-border/50 pt-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                              {task.assigneeInitial}
                            </span>
                            <span className="truncate text-[11px] text-foreground/80">
                              {task.assigneeName}
                            </span>
                          </div>
                          <span className="shrink-0 text-[10.5px] text-muted-foreground">
                            {formatRelativeUpdate(task.updatedAt).replace(/^更新于\s*/, "")}
                          </span>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
