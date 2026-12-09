"use client";

import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  HashIcon,
  MessageSquareIcon,
  MessageSquareShareIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactElement, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { MarkdownContent } from "@/components/shared/markdown-content";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { formatRelativeUpdate } from "@/lib/time-utils";
import { canDeleteTask, canDeleteTaskAsset, canEditTask } from "@kova/protocol";
import { useWorkbenchStore } from "@/stores/workbench-store";
import {
  TASK_COLUMNS,
  TASK_PRIORITIES,
  type TaskAsset,
  type TaskItem,
  type TaskPriority,
  type TaskStatus,
} from "@/types/workbench";
import { TaskAddAssetDialog, TaskAssetPreviewDialog } from "./task-asset-dialogs";
import { buildTaskExecutorOptions, parseTaskExecutorValue } from "./task-agent-options";
import { TaskAssigneeSelect } from "./task-assignee-select";
import { TaskExecutorSelect } from "./task-executor-select";
import { TaskPriorityIcon, TaskPriorityTooltipIcon } from "./task-priority-badge";
import { TaskSidecarPanel } from "./task-sidecar-panel";
import { TaskStatusIcon, TaskStatusTooltipIcon } from "./task-status-icon";

const STATUS_ITEMS = TASK_COLUMNS.map((col) => ({
  value: col.status,
  label: col.label,
}));

const PRIORITY_ITEMS = TASK_PRIORITIES.map((p) => ({
  value: p.value,
  label: p.label,
}));

interface TaskDetailTabProps {
  task: TaskItem;
  roomName: string;
  canSendToChat?: boolean;
}

export function TaskDetailTab({
  task,
  roomName,
  canSendToChat = true,
}: TaskDetailTabProps): ReactElement {
  const currentUser = useWorkbenchStore((s) => s.currentUser);
  const rolesByWorkspace = useWorkbenchStore((s) => s.store?.rolesByWorkspace);
  const rawWorkspaceMembers = useWorkbenchStore(
    (s) => s.store?.membersByWorkspace?.[task.workspaceId]
  );
  const allAgents = useWorkbenchStore((s) => s.store?.agents);
  const allRuntimeMachines = useWorkbenchStore((s) => s.store?.runtimeMachines);
  const workspaceMembers = useMemo(() => rawWorkspaceMembers ?? [], [rawWorkspaceMembers]);
  const customAgents = useMemo(
    () => (allAgents ?? []).filter((a) => a.workspaceId === task.workspaceId),
    [allAgents, task.workspaceId]
  );
  const runtimeMachines = useMemo(
    () => (allRuntimeMachines ?? []).filter((m) => m.workspaceId === task.workspaceId),
    [allRuntimeMachines, task.workspaceId]
  );
  const currentRole = rolesByWorkspace?.[task.workspaceId] ?? "member";
  const canEditCurrentTask = canEditTask(currentRole, task, currentUser);
  const canDeleteCurrentTask = canDeleteTask(currentRole, task, currentUser?.id);
  const piInfo = useWorkbenchStore((s) => s.piInfo);
  const allTaskSessions = useWorkbenchStore((s) => s.store?.taskSessions);
  const streamingByTaskSession = useWorkbenchStore((s) => s.streamingByTaskSession);

  const openBoardTab = useWorkbenchStore((s) => s.openBoardTab);
  const openTaskSessionTab = useWorkbenchStore((s) => s.openTaskSessionTab);
  const startTaskSession = useWorkbenchStore((s) => s.startTaskSession);
  const createAndOpenTaskSession = useWorkbenchStore((s) => s.createAndOpenTaskSession);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const deleteTask = useWorkbenchStore((s) => s.deleteTask);
  const addTaskComment = useWorkbenchStore((s) => s.addTaskComment);
  const addTaskAsset = useWorkbenchStore((s) => s.addTaskAsset);
  const deleteTaskAsset = useWorkbenchStore((s) => s.deleteTaskAsset);
  const deleteTaskSession = useWorkbenchStore((s) => s.deleteTaskSession);
  const sendTaskToChat = useWorkbenchStore((s) => s.sendTaskToChat);

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [selectedExecutorValue, setSelectedExecutorValue] = useState("__cloud__");
  const [saving, setSaving] = useState(false);
  const [savedHint, setSavedHint] = useState(false);

  const [activitiesOpen, setActivitiesOpen] = useState(true);
  const [commentText, setCommentText] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [executingTask, setExecutingTask] = useState(false);

  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<TaskAsset | null>(null);

  const executorOptions = useMemo(
    () =>
      buildTaskExecutorOptions({
        customAgents,
        runtimeMachines,
        currentUserId: currentUser?.id,
      }),
    [customAgents, runtimeMachines, currentUser?.id]
  );

  const effectiveExecutorValue = executorOptions.some((o) => o.value === selectedExecutorValue)
    ? selectedExecutorValue
    : "__cloud__";

  const priority = task.priority ?? "medium";
  const activities = task.activities ?? [];
  const comments = task.comments ?? [];
  const assets = task.assets ?? [];

  const taskSessions = useMemo(() => {
    const list = (allTaskSessions ?? []).filter(
      (session) =>
        session.taskId === task.id &&
        (!currentUser || !session.createdByUserId || session.createdByUserId === currentUser.id)
    );
    return [...list].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [allTaskSessions, task.id, currentUser]);

  const sessionTitleById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const session of taskSessions) {
      map[session.id] = session.title;
    }
    return map;
  }, [taskSessions]);

  const canDeleteAsset = (asset: TaskAsset): boolean =>
    canDeleteTaskAsset(
      currentRole,
      {
        taskCreatedByUserId: task.createdByUserId,
        assetSessionOwnerUserId:
          asset.sessionId && asset.sessionId in sessionTitleById ? currentUser?.id : null,
      },
      currentUser?.id
    );

  const isContentDirty =
    title.trim() !== task.title || description.trim() !== (task.description ?? "");

  const handleSaveContent = async (): Promise<void> => {
    if (!canEditCurrentTask || !title.trim() || saving) return;
    setSaving(true);
    try {
      await updateTask(task.id, {
        title: title.trim(),
        description,
      });
      setSavedHint(true);
      setTimeout(() => setSavedHint(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteTask = async (): Promise<void> => {
    if (executingTask) return;
    setExecutingTask(true);
    try {
      const executor = parseTaskExecutorValue(effectiveExecutorValue, executorOptions);
      await startTaskSession(task, {
        agentId: executor.agentId,
        runtimeId: executor.runtimeId,
      });
    } finally {
      setExecutingTask(false);
    }
  };

  const handleNewSession = async (): Promise<void> => {
    if (executingTask) return;
    setExecutingTask(true);
    try {
      const executor = parseTaskExecutorValue(effectiveExecutorValue, executorOptions);
      await createAndOpenTaskSession(task, {
        agentId: executor.agentId,
        runtimeId: executor.runtimeId,
      });
    } finally {
      setExecutingTask(false);
    }
  };

  const submitComment = async (): Promise<void> => {
    const trimmed = commentText.trim();
    if (!trimmed || commentSubmitting) return;
    setCommentSubmitting(true);
    try {
      const created = await addTaskComment(task.id, trimmed);
      if (created) {
        setCommentText("");
      }
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleCommentSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitComment();
  };

  const handleCommentKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitComment();
    }
  };

  return (
    <section
      aria-label={`任务详情 ${task.code}`}
      className="flex h-full min-w-0 flex-1 flex-col bg-background"
    >
      {/* Top Action Strip */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
            onClick={openBoardTab}
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            <span>返回任务列表</span>
          </Button>

          <div className="h-4 w-px bg-border" aria-hidden="true" />

          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <TaskStatusTooltipIcon status={task.status} />
            <span className="font-mono font-medium text-foreground">{task.code}</span>
            <TaskPriorityTooltipIcon priority={priority} />
            {roomName && (
              <>
                <span>/</span>
                <span className="inline-flex items-center gap-1 truncate">
                  <HashIcon aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate">{roomName}</span>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {(task.status === "todo" || task.status === "in_progress") && (
            <TaskExecutorSelect
              options={executorOptions}
              value={effectiveExecutorValue}
              disabled={executingTask}
              triggerClassName="hidden w-[184px] sm:inline-flex"
              onValueChange={setSelectedExecutorValue}
            />
          )}

          {task.status === "todo" && (
            <Button
              type="button"
              size="xs"
              disabled={executingTask}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => void handleExecuteTask()}
            >
              <PlayIcon aria-hidden="true" className="size-3 fill-current" />
              <span>{executingTask ? "进入中..." : "执行"}</span>
            </Button>
          )}

          {task.status === "in_progress" && (
            <Button
              type="button"
              size="xs"
              disabled={executingTask}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => void handleNewSession()}
            >
              <PlusIcon aria-hidden="true" className="size-3.5" />
              <span>{executingTask ? "创建中..." : "新建会话"}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={!canSendToChat}
            title={canSendToChat ? "发送到群聊讨论" : "暂未加入任何群聊"}
            className="h-7 gap-1.5 text-xs"
            onClick={() => sendTaskToChat(task)}
          >
            <MessageSquareShareIcon aria-hidden="true" className="size-3.5" />
            <span className="hidden sm:inline">发送到群聊讨论</span>
          </Button>

          {canDeleteCurrentTask && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="删除任务"
              title="删除任务"
              className="size-7 text-muted-foreground hover:text-destructive"
              onClick={() => void deleteTask(task.id)}
            >
              <Trash2Icon aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* 2-Column Body: Left Detail/Activity/Comments + Right Sessions & Assets Sidecar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-7">
            <div className="mx-auto w-full max-w-3xl space-y-6">
              {/* Editable Title + Timestamps */}
              <div className="space-y-1.5">
                <input
                  type="text"
                  value={title}
                  readOnly={!canEditCurrentTask}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    if (canEditCurrentTask && title.trim() && title.trim() !== task.title) {
                      void handleSaveContent();
                    }
                  }}
                  aria-label="任务标题"
                  className="w-full border-0 bg-transparent text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/60 read-only:cursor-default"
                  placeholder="输入任务标题..."
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <ClockIcon aria-hidden="true" className="size-3.5" />
                    创建于 {new Date(task.createdAt).toLocaleString("zh-CN")}
                  </span>
                  <span>{formatRelativeUpdate(task.updatedAt)}</span>
                  {!canEditCurrentTask && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      只读 · 仅创建人/负责人/管理员可编辑
                    </span>
                  )}
                </div>
              </div>

              {/* Structured Metadata Grid */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border bg-muted/30 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">状态</span>
                  <div className="flex items-center gap-1.5">
                    <TaskStatusTooltipIcon status={task.status} />
                    <Select
                      items={STATUS_ITEMS}
                      value={task.status}
                      disabled={!canEditCurrentTask}
                      onValueChange={(value) => {
                        if (canEditCurrentTask && value && value !== task.status) {
                          void updateTask(task.id, { status: value as TaskStatus });
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="h-7 min-w-0 flex-1 bg-background text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {STATUS_ITEMS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            <span className="inline-flex items-center gap-2">
                              <TaskStatusIcon
                                status={item.value as TaskStatus}
                                className="size-3.5"
                              />
                              <span>{item.label}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    优先级
                  </span>
                  <div className="flex items-center gap-1.5">
                    <TaskPriorityTooltipIcon priority={priority} />
                    <Select
                      items={PRIORITY_ITEMS}
                      value={priority}
                      disabled={!canEditCurrentTask}
                      onValueChange={(value) => {
                        if (canEditCurrentTask && value && value !== priority) {
                          void updateTask(task.id, { priority: value as TaskPriority });
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="h-7 min-w-0 flex-1 bg-background text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {PRIORITY_ITEMS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            <span className="inline-flex items-center gap-2">
                              <TaskPriorityIcon
                                priority={item.value as TaskPriority}
                                className="size-3.5"
                              />
                              <span>{item.label}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    负责人（真人）
                  </span>
                  <TaskAssigneeSelect
                    members={workspaceMembers}
                    valueUserId={task.assigneeUserId}
                    fallbackName={task.assigneeName}
                    fallbackInitial={task.assigneeInitial}
                    disabled={!canEditCurrentTask}
                    ariaLabel="负责人（真人）"
                    triggerSize="sm"
                    triggerClassName="h-7 w-full bg-background text-xs"
                    onSelectMember={(member) => {
                      if (canEditCurrentTask) {
                        void updateTask(task.id, {
                          assigneeUserId: member.userId,
                          assigneeName: member.name,
                        });
                      }
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    截止时间
                  </span>
                  <div className="flex items-center gap-1">
                    <div className="relative flex flex-1 items-center">
                      <CalendarIcon
                        aria-hidden="true"
                        className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
                      />
                      <input
                        type="date"
                        aria-label="截止时间"
                        disabled={!canEditCurrentTask}
                        value={task.dueDate ?? ""}
                        onChange={(e) => {
                          if (canEditCurrentTask) {
                            void updateTask(task.id, { dueDate: e.target.value });
                          }
                        }}
                        className="h-7 w-full rounded-lg border border-input bg-background pr-2 pl-7 text-xs text-foreground transition-shadow outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </div>
                    {canEditCurrentTask && task.dueDate && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="清除截止时间"
                        className="size-7 shrink-0 text-muted-foreground"
                        onClick={() => void updateTask(task.id, { dueDate: "" })}
                      >
                        <XIcon aria-hidden="true" className="size-3" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Description Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={`task-desc-${task.id}`}
                    className="text-xs font-medium text-muted-foreground"
                  >
                    任务说明与上下文
                  </label>
                  <div className="flex items-center gap-2">
                    {savedHint && (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                        <CheckIcon aria-hidden="true" className="size-3.5" />
                        已保存
                      </span>
                    )}
                    {canEditCurrentTask && isContentDirty && (
                      <Button
                        type="button"
                        size="xs"
                        disabled={!title.trim() || saving}
                        onClick={() => void handleSaveContent()}
                      >
                        {saving ? "保存中..." : "保存修改"}
                      </Button>
                    )}
                  </div>
                </div>
                <Textarea
                  id={`task-desc-${task.id}`}
                  value={description}
                  readOnly={!canEditCurrentTask}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="记录任务目标、验收标准、技术上下文或需要让 AI 协助处理的事项..."
                  rows={5}
                  className="resize-y bg-card text-sm leading-relaxed read-only:cursor-default read-only:opacity-85"
                />
              </div>

              <Separator />

              {/* Activity Timeline */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setActivitiesOpen((prev) => !prev)}
                  className="flex items-center gap-1.5 text-sm font-medium text-foreground hover:text-foreground/80"
                >
                  {activitiesOpen ? (
                    <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  ) : (
                    <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  )}
                  <ActivityIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span>动态</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    ({activities.length} 条)
                  </span>
                </button>

                {activitiesOpen && (
                  <ol className="space-y-2.5 pl-2">
                    {activities.map((act) => (
                      <li key={act.id} className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                            {act.actorInitial}
                          </span>
                          <span className="font-medium text-foreground">{act.actorName}</span>
                          <span className="truncate text-muted-foreground">{act.summary}</span>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {formatRelativeUpdate(act.createdAt).replace(/^更新于\s*/, "")}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <Separator />

              {/* Comments Section */}
              <div className="space-y-4 pb-4">
                <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <MessageSquareIcon
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground"
                  />
                  <span>评论</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    ({comments.length})
                  </span>
                </div>

                {comments.length === 0 ? (
                  <p className="rounded-xl border border-dashed bg-muted/20 px-4 py-5 text-center text-xs text-muted-foreground">
                    暂无评论，可以在下方补充进展记录或讨论意见
                  </p>
                ) : (
                  <div className="space-y-3">
                    {comments.map((comment) => (
                      <div
                        key={comment.id}
                        className="rounded-xl border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                              {comment.authorInitial}
                            </span>
                            <span className="font-medium text-foreground">
                              {comment.authorName}
                            </span>
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {new Date(comment.createdAt).toLocaleString("zh-CN")}
                          </span>
                        </div>
                        <MarkdownContent
                          content={comment.content}
                          variant="compact"
                          className="text-foreground/90"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Pinned Bottom Comment Composer */}
          <div className="shrink-0 border-t bg-background/95 px-6 py-3">
            <form onSubmit={handleCommentSubmit} className="mx-auto w-full max-w-3xl">
              <div className="flex items-end gap-2 rounded-xl border bg-card p-2 shadow-xs/5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
                <textarea
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={handleCommentKeyDown}
                  placeholder="留下评论...（⌘/Ctrl + Enter 发送）"
                  rows={2}
                  className="min-h-[44px] flex-1 resize-none border-0 bg-transparent px-2 py-1 text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <Button
                  type="submit"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label="发表评论"
                  disabled={!commentText.trim() || commentSubmitting}
                >
                  <ArrowUpIcon aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </form>
          </div>
        </div>

        <TaskSidecarPanel
          task={task}
          taskSessions={taskSessions}
          assets={assets}
          sessionTitleById={sessionTitleById}
          streamingByTaskSession={streamingByTaskSession}
          piInfo={piInfo}
          onOpenSession={(sessionId) => openTaskSessionTab(task, sessionId)}
          onCreateSession={() => void handleNewSession()}
          onDeleteSession={deleteTaskSession}
          creatingSession={executingTask}
          onOpenAddAsset={() => setAddAssetOpen(true)}
          onPreviewAsset={setPreviewAsset}
          canDeleteAsset={canDeleteAsset}
          onDeleteAsset={(assetId) => void deleteTaskAsset(task.id, assetId)}
        />
      </div>

      <TaskAddAssetDialog
        open={addAssetOpen}
        onOpenChange={setAddAssetOpen}
        onAddAsset={(input) => addTaskAsset(task.id, input)}
      />

      <TaskAssetPreviewDialog
        asset={previewAsset}
        sessionTitleById={sessionTitleById}
        onClose={() => setPreviewAsset(null)}
        onOpenSession={(sessionId) => openTaskSessionTab(task, sessionId)}
      />
    </section>
  );
}
