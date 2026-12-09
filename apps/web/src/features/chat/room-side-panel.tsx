"use client";

import {
  canEditTask,
  getLocalCliBrandHint,
  hasWorkspacePermission,
  type WorkspaceRole,
} from "@kova/protocol";

import {
  ArrowLeftIcon,
  AtSignIcon,
  BotIcon,
  BrainIcon,
  CheckIcon,
  ClipboardCheckIcon,
  CloudIcon,
  CopyIcon,
  FolderGit2Icon,
  FolderIcon,
  HistoryIcon,
  LaptopIcon,
  MegaphoneIcon,
  MessageSquareTextIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  SparklesIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, Fragment, type ReactElement, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { isKovaAgentIdentity, KovaAvatar } from "@/components/shared/kova-mascot";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { LocalDirectoryPickerDialog } from "@/features/runtimes/local-directory-picker-dialog";
import { TaskCreateDialog } from "@/features/tasks/task-create-dialog";
import { TaskPriorityIcon } from "@/features/tasks/task-priority-badge";
import { TaskStatusIcon } from "@/features/tasks/task-status-icon";
import {
  formatDatePillLabel,
  formatMessageTime,
  formatRelativeUpdate,
  getDayKey,
} from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { CreateTaskInput, RoomSidePanelTab } from "@/stores/workbench/types";
import type { WorkspaceMemberItem } from "@kova/protocol";
import {
  TASK_COLUMNS,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type ChatMessageItem,
  type CustomAgentItem,
  type Room,
  type RoomAiReplyMode,
  type RoomMember,
  type RuntimeMachineItem,
  type SettingsSection,
  type TaskItem,
  type TaskStatus,
} from "@/types/workbench";

export type { RoomSidePanelTab };

export type AddRoomMemberInput =
  | { kind: "custom_agent"; agentId: string }
  | { kind: "local_runtime"; runtimeId: string }
  | { kind: "human"; userId: string };

export interface RoomSidePanelProps {
  tab: RoomSidePanelTab;
  onTabChange: (tab: RoomSidePanelTab) => void;
  onClose: () => void;
  room: Room;
  messages: ChatMessageItem[];
  tasks: TaskItem[];
  sessionCountByTaskId: Record<string, number>;
  defaultAssigneeName: string;
  currentUserId?: string;
  currentRole?: WorkspaceRole;
  canDeleteRoom: boolean;
  isBusy: boolean;
  workspaceAgents: CustomAgentItem[];
  workspaceMachines: RuntimeMachineItem[];
  workspaceMembers: WorkspaceMemberItem[];
  onOpenTask: (task: TaskItem) => void;
  onCreateTask: (input: CreateTaskInput) => Promise<unknown>;
  onUpdateTaskStatus: (taskId: string, status: TaskStatus) => Promise<void> | void;
  onJumpToMessage: (messageId: string) => void;
  onMentionMember: (member: RoomMember) => void;
  onUpdateRoom: (patch: {
    name?: string;
    description?: string | null;
    announcement?: string | null;
    aiReplyMode?: RoomAiReplyMode;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateMyRoomPreferences: (patch: {
    localWorkingDirectory: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  onResetRoom: () => Promise<void>;
  onDeleteRoom: () => Promise<{ ok: boolean; error?: string }>;
  onAddMember: (input: AddRoomMemberInput) => Promise<{ ok: boolean; error?: string }>;
  onRemoveMember: (memberId: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab?: (section?: SettingsSection) => void;
}

const TAB_TITLES: Record<RoomSidePanelTab, string> = {
  tasks: "本群任务",
  announcement: "群公告",
  history: "历史信息",
  members: "添加成员",
  settings: "群设置",
};

function getToneClass(tone?: string): string {
  switch (tone) {
    case "blue":
      return "bg-blue-600 text-white";
    case "emerald":
      return "bg-emerald-600 text-white";
    case "amber":
      return "bg-amber-600 text-white";
    case "violet":
      return "bg-violet-600 text-white";
    default:
      return "bg-muted text-foreground";
  }
}

function getTabIcon(tab: RoomSidePanelTab): ReactElement {
  switch (tab) {
    case "tasks":
      return <ClipboardCheckIcon aria-hidden="true" className="size-3.5 text-foreground/85" />;
    case "announcement":
      return (
        <MegaphoneIcon aria-hidden="true" className="size-3.5 text-amber-600 dark:text-amber-400" />
      );
    case "history":
      return <HistoryIcon aria-hidden="true" className="size-3.5 text-sky-600 dark:text-sky-400" />;
    case "members":
      return (
        <UserPlusIcon
          aria-hidden="true"
          className="size-3.5 text-emerald-600 dark:text-emerald-400"
        />
      );
    case "settings":
    default:
      return (
        <Settings2Icon
          aria-hidden="true"
          className="size-3.5 text-violet-600 dark:text-violet-400"
        />
      );
  }
}

type RoomTaskFilter = "all" | "todo" | "in_progress" | "in_review" | "blocked";

interface RoomTasksViewProps {
  roomName: string;
  tasks: TaskItem[];
  sessionCountByTaskId: Record<string, number>;
  canEditTask: (task: TaskItem) => boolean;
  onOpenTask: (task: TaskItem) => void;
  onUpdateTaskStatus: (taskId: string, status: TaskStatus) => Promise<void> | void;
  onRequestCreate: (status?: TaskStatus) => void;
}

function RoomTasksView({
  roomName,
  tasks,
  sessionCountByTaskId,
  canEditTask: canEditTaskItem,
  onOpenTask,
  onUpdateTaskStatus,
  onRequestCreate,
}: RoomTasksViewProps): ReactElement {
  const [statusFilter, setStatusFilter] = useState<RoomTaskFilter>("all");

  const counts = useMemo(() => {
    let todo = 0;
    let inProgress = 0;
    let inReview = 0;
    let blocked = 0;
    for (const task of tasks) {
      if (task.status === "todo" || task.status === "backlog") todo += 1;
      else if (task.status === "in_progress") inProgress += 1;
      else if (task.status === "in_review") inReview += 1;
      else if (task.status === "blocked") blocked += 1;
    }
    return { total: tasks.length, todo, inProgress, inReview, blocked };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    if (statusFilter === "all") return tasks;
    if (statusFilter === "todo") {
      return tasks.filter((t) => t.status === "todo" || t.status === "backlog");
    }
    return tasks.filter((t) => t.status === statusFilter);
  }, [tasks, statusFilter]);

  const filterChips: { id: RoomTaskFilter; label: string; count: number }[] = [
    { id: "all", label: "全部", count: counts.total },
    { id: "todo", label: "待办", count: counts.todo },
    { id: "in_progress", label: "进行中", count: counts.inProgress },
    { id: "in_review", label: "审核中", count: counts.inReview },
    ...(counts.blocked > 0
      ? [{ id: "blocked" as const, label: "阻塞", count: counts.blocked }]
      : []),
  ];

  const handleEmptyCreate = (): void => {
    const defaultStatus: TaskStatus =
      statusFilter === "in_progress"
        ? "in_progress"
        : statusFilter === "in_review"
          ? "in_review"
          : statusFilter === "blocked"
            ? "blocked"
            : "todo";
    onRequestCreate(defaultStatus);
  };

  return (
    <div className="flex min-h-full flex-col justify-between p-3.5">
      <div className="space-y-3">
        {/* 快捷状态筛选条 */}
        <div className="flex flex-wrap items-center gap-1">
          {filterChips.map((chip) => {
            const active = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setStatusFilter(chip.id)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                  active
                    ? "border-foreground bg-foreground text-background"
                    : "border-border/80 bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                )}
              >
                <span>{chip.label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-75">{chip.count}</span>
              </button>
            );
          })}
        </div>

        {/* 精简任务表格 */}
        {filteredTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-muted/20 px-4 py-8 text-center">
            <p className="text-xs font-medium text-foreground">
              {tasks.length === 0 ? `「${roomName}」还没有关联任务` : "当前筛选下暂无任务"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {tasks.length === 0
                ? "可直接创建任务，或悬停群消息点击“转为看板任务”。"
                : "可以切换上方状态标签或新建任务。"}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={handleEmptyCreate}
              className="mt-3 gap-1"
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              新建任务
            </Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-background/85">
            <Table className="table-fixed text-xs">
              <TableHeader className="bg-muted/35">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 w-[38px] px-1.5 text-center text-[11px]">
                    状态
                  </TableHead>
                  <TableHead className="h-8 px-2 text-[11px]">任务</TableHead>
                  <TableHead className="h-8 w-[74px] px-2 text-right text-[11px]">负责人</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTasks.map((task) => {
                  const priority = task.priority ?? "medium";
                  const activityCount =
                    (sessionCountByTaskId[task.id] ?? 0) + (task.comments?.length ?? 0);

                  return (
                    <TableRow
                      key={task.id}
                      onClick={() => onOpenTask(task)}
                      className="cursor-pointer transition-colors hover:bg-accent/45"
                    >
                      <TableCell
                        className="px-1.5 py-2 text-center align-middle"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {canEditTaskItem(task) ? (
                          <Menu>
                            <MenuTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label={`更改状态（当前：${TASK_STATUS_LABEL[task.status]}）`}
                                  title={`状态：${TASK_STATUS_LABEL[task.status]}（点击切换）`}
                                  onClick={(event) => event.stopPropagation()}
                                  className="inline-flex size-6 items-center justify-center rounded-md transition-colors hover:bg-muted"
                                />
                              }
                            >
                              <TaskStatusIcon status={task.status} className="size-3.5" />
                            </MenuTrigger>
                            <MenuPopup
                              align="start"
                              className="w-36"
                              onClick={(event) => event.stopPropagation()}
                            >
                              {TASK_COLUMNS.map((col) => (
                                <MenuItem
                                  key={col.status}
                                  closeOnClick
                                  onClick={() => void onUpdateTaskStatus(task.id, col.status)}
                                >
                                  <TaskStatusIcon status={col.status} className="size-3.5" />
                                  <span className="flex-1">{col.label}</span>
                                  {task.status === col.status && (
                                    <CheckIcon
                                      aria-hidden="true"
                                      className="size-3 text-foreground"
                                    />
                                  )}
                                </MenuItem>
                              ))}
                            </MenuPopup>
                          </Menu>
                        ) : (
                          <span
                            title={`状态：${TASK_STATUS_LABEL[task.status]}（仅创建人、负责人或管理员可修改）`}
                            className="inline-flex size-6 items-center justify-center rounded-md opacity-80"
                          >
                            <TaskStatusIcon status={task.status} className="size-3.5" />
                          </span>
                        )}
                      </TableCell>

                      <TableCell className="min-w-0 px-2 py-2 align-middle">
                        <div className="flex items-center gap-1.5">
                          <span
                            title={`优先级：${TASK_PRIORITY_LABEL[priority]}`}
                            className="inline-flex shrink-0 items-center"
                          >
                            <TaskPriorityIcon priority={priority} className="size-3" />
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {task.code}
                          </span>
                          {activityCount > 0 && (
                            <span
                              title="相关会话与评论数"
                              className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground/80 tabular-nums"
                            >
                              <MessageSquareTextIcon aria-hidden="true" className="size-2.5" />
                              {activityCount}
                            </span>
                          )}
                        </div>
                        <div
                          title={task.title}
                          className="mt-0.5 truncate text-xs font-medium text-foreground"
                        >
                          {task.title}
                        </div>
                      </TableCell>

                      <TableCell className="px-2 py-2 text-right align-middle">
                        <span
                          title={
                            task.dueDate
                              ? `负责人：${task.assigneeName} · 截止 ${task.dueDate}`
                              : `负责人：${task.assigneeName}`
                          }
                          className="inline-flex max-w-full items-center justify-end gap-1"
                        >
                          <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-semibold text-foreground">
                            {task.assigneeInitial}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {task.assigneeName}
                          </span>
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {tasks.length > 0 && (
        <p className="mt-3 pt-2 text-center text-[10.5px] text-muted-foreground/80">
          点击任意任务行进入详情页 · 点击状态图标可快捷流转
        </p>
      )}
    </div>
  );
}

interface RoomSettingsOverviewSectionProps {
  room: Room;
  currentUserId?: string;
  canManageRoom: boolean;
  canManageAnyRoom: boolean;
  workspaceMachines: RuntimeMachineItem[];
  onTabChange: (tab: RoomSidePanelTab) => void;
  onMentionMember: (member: RoomMember) => void;
  onRemoveMember: (memberId: string) => Promise<{ ok: boolean; error?: string }>;
}

function RoomSettingsOverviewSection({
  room,
  currentUserId,
  canManageRoom,
  canManageAnyRoom,
  workspaceMachines,
  onTabChange,
  onMentionMember,
  onRemoveMember,
}: RoomSettingsOverviewSectionProps): ReactElement {
  const agentMembers = useMemo(
    () => room.members.filter((m) => m.kind === "agent"),
    [room.members]
  );
  const humanMembers = useMemo(
    () => room.members.filter((m) => m.kind === "human"),
    [room.members]
  );

  const runtimeOnlineMap = useMemo(() => {
    const map = new Map<string, { online: boolean; machineName: string }>();
    for (const machine of workspaceMachines) {
      for (const rt of machine.runtimes) {
        map.set(rt.id, {
          online: machine.status === "online" && rt.status === "online",
          machineName: machine.name,
        });
      }
    }
    return map;
  }, [workspaceMachines]);

  return (
    <div className="space-y-4">
      {/* 置顶群公告摘要 */}
      <div className="space-y-1.5 border-t pt-4">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <MegaphoneIcon
              aria-hidden="true"
              className="size-3.5 text-amber-600 dark:text-amber-400"
            />
            <span>置顶群公告</span>
          </span>
          <button
            type="button"
            onClick={() => onTabChange("announcement")}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <PencilIcon aria-hidden="true" className="size-2.5" />
            <span>{room.announcement ? "编辑" : "添加"}</span>
          </button>
        </div>

        {room.announcement ? (
          <button
            type="button"
            onClick={() => onTabChange("announcement")}
            className="w-full rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5 text-left transition-colors hover:border-amber-500/40 hover:bg-amber-500/[0.09]"
          >
            <p className="line-clamp-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
              {room.announcement}
            </p>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onTabChange("announcement")}
            className="w-full rounded-xl border border-dashed border-border/80 bg-muted/25 px-3 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-muted/40 hover:text-foreground"
          >
            暂无群公告，点击添加后将自动同步为智能体上下文
          </button>
        )}
      </div>

      {/* 群内智能体 */}
      <div className="space-y-2 border-t pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <BotIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span>群内智能体 ({agentMembers.length})</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onTabChange("members")}
            className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <PlusIcon aria-hidden="true" className="size-3" />
            拉入
          </Button>
        </div>

        <div className="space-y-1.5">
          {agentMembers.map((agent) => {
            const runtimeStatus = agent.runtimeId
              ? runtimeOnlineMap.get(agent.runtimeId)
              : undefined;
            const isRuntime = agent.agentSource === "runtime";

            return (
              <div
                key={agent.id}
                className="group flex items-center gap-2.5 rounded-xl border border-border/75 bg-background/85 px-2.5 py-2 text-xs transition-colors hover:border-border"
              >
                <div className="relative shrink-0">
                  {isRuntime ? (
                    <span className="flex size-7 items-center justify-center rounded-lg border bg-background">
                      <ProductBrandIcon hint={agent.brandHint} className="size-4" />
                    </span>
                  ) : isKovaAgentIdentity(agent) ? (
                    <KovaAvatar className="size-7 rounded-lg" />
                  ) : (
                    <span
                      className={cn(
                        "flex size-7 items-center justify-center rounded-lg text-[10px] font-semibold",
                        getToneClass(agent.avatarTone)
                      )}
                    >
                      {agent.avatarText.slice(0, 2)}
                    </span>
                  )}
                  {isRuntime && (
                    <span
                      title={runtimeStatus?.online ? "本地节点在线" : "本地节点离线"}
                      className={cn(
                        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
                        runtimeStatus?.online ? "bg-emerald-500" : "bg-muted-foreground/45"
                      )}
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{agent.name}</span>
                    <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                      @{agent.handle}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                    {isRuntime ? (
                      <span className="inline-flex items-center gap-1 truncate">
                        <LaptopIcon aria-hidden="true" className="size-2.5 shrink-0" />
                        <span className="truncate">
                          {runtimeStatus?.machineName ?? agent.machineName ?? "本地节点"}
                          {runtimeStatus ? (runtimeStatus.online ? " · 在线" : " · 离线") : ""}
                        </span>
                      </span>
                    ) : agent.role ? (
                      <span className="truncate">{agent.role}</span>
                    ) : (
                      <span>{agent.agentSource === "custom" ? "自定义智能体" : "内置智能体"}</span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`在输入框 @${agent.handle}`}
                    title={`@${agent.handle}`}
                    onClick={() => onMentionMember(agent)}
                    className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <AtSignIcon aria-hidden="true" className="size-3.5" />
                  </button>
                  {canManageRoom && agentMembers.length > 1 && (
                    <button
                      type="button"
                      aria-label={`移出 ${agent.name}`}
                      title="移出群聊"
                      onClick={() => void onRemoveMember(agent.id)}
                      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <XIcon aria-hidden="true" className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 人类协作者 */}
      <div className="space-y-2 border-t pt-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <UsersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <span>协作成员 ({humanMembers.length})</span>
            </div>
            <p className="mt-0.5 text-[10.5px] text-muted-foreground">仅受邀成员可见此群聊</p>
          </div>
          {canManageRoom && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onTabChange("members")}
              className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              邀请
            </Button>
          )}
        </div>

        <div className="space-y-1.5">
          {humanMembers.map((member) => {
            const isMe = Boolean(currentUserId && member.id === currentUserId);
            return (
              <div
                key={member.id}
                className="group flex items-center gap-2.5 rounded-xl border border-border/75 bg-background/85 px-2.5 py-2 text-xs transition-colors hover:border-border"
              >
                <UserAvatar
                  name={member.name}
                  avatar={member.avatar}
                  avatarText={member.avatarText}
                  avatarTone={member.avatarTone}
                  decorative
                  className="size-6.5 shrink-0"
                  fallbackClassName="text-[10px]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{member.name}</span>
                    {isMe && (
                      <Badge variant="secondary" className="h-4 px-1 text-[9.5px]">
                        我
                      </Badge>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                    @{member.handle}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`在输入框 @${member.handle}`}
                    title={`@${member.handle}`}
                    onClick={() => onMentionMember(member)}
                    className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <AtSignIcon aria-hidden="true" className="size-3.5" />
                  </button>
                  {humanMembers.length > 1 &&
                    (room.isDefault ? canManageAnyRoom : isMe || canManageRoom) && (
                      <button
                        type="button"
                        aria-label={isMe ? "退出群聊" : `移出 ${member.name}`}
                        title={isMe ? "退出群聊" : "移出群聊"}
                        onClick={() => void onRemoveMember(member.id)}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <XIcon aria-hidden="true" className="size-3.5" />
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface RoomAnnouncementViewProps {
  room: Room;
  canManageRoom: boolean;
  onUpdateRoom: RoomSidePanelProps["onUpdateRoom"];
}

function RoomAnnouncementView({
  room,
  canManageRoom,
  onUpdateRoom,
}: RoomAnnouncementViewProps): ReactElement {
  const [draft, setDraft] = useState(room.announcement ?? "");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const handleSave = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const next = draft.trim() || null;
      const res = await onUpdateRoom({ announcement: next });
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.error ?? "保存公告失败" });
      } else {
        setFeedback({ tone: "info", text: next ? "群公告已保存并同步" : "群公告已清空" });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onUpdateRoom({ announcement: null });
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.error ?? "清空公告失败" });
      } else {
        setDraft("");
        setFeedback({ tone: "info", text: "群公告已清空" });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      {feedback && (
        <div
          className={cn(
            "rounded-lg border px-3 py-2 text-xs",
            feedback.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      <Form className="space-y-3" onSubmit={handleSave}>
        <Field>
          <FieldLabel>置顶公告内容</FieldLabel>
          <Textarea
            value={draft}
            disabled={!canManageRoom}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="输入团队约定、当前版本分支或协作规范…"
            rows={7}
          />
        </Field>

        <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          群公告不仅向所有成员置顶展示，还会自动注入群内 AI 智能体的系统上下文。
        </div>

        {canManageRoom && (
          <div className="flex items-center justify-between gap-2 pt-1">
            {room.announcement ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => void handleClear()}
                className="text-muted-foreground hover:text-destructive"
              >
                清空公告
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "保存中..." : "保存公告"}
            </Button>
          </div>
        )}
      </Form>

      <div className="border-t pt-3 text-[11px] text-muted-foreground">
        {formatRelativeUpdate(room.updatedAt)}
      </div>
    </div>
  );
}

type HistoryFilter = "all" | "agent" | "attachments" | "tools";

interface RoomHistoryViewProps {
  messages: ChatMessageItem[];
  onJumpToMessage: (messageId: string) => void;
}

function RoomHistoryView({ messages, onJumpToMessage }: RoomHistoryViewProps): ReactElement {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: ChatMessageItem[] = [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (filter === "agent" && m.senderKind !== "agent") continue;
      if (filter === "attachments" && !(m.attachments && m.attachments.length > 0)) continue;
      if (filter === "tools" && !(m.toolCalls && m.toolCalls.length > 0) && !m.thinking) continue;

      if (q) {
        const hay = [
          m.content,
          m.senderName,
          m.senderHandle,
          m.thinking ?? "",
          ...(m.toolCalls?.map((t) => t.name) ?? []),
          ...(m.attachments?.map((a) => a.filename) ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      list.push(m);
    }
    return list;
  }, [messages, query, filter]);

  const filterOptions: { id: HistoryFilter; label: string }[] = [
    { id: "all", label: "全部" },
    { id: "agent", label: "AI 回复" },
    { id: "attachments", label: "含附件" },
    { id: "tools", label: "工具/思考" },
  ];

  return (
    <div className="space-y-3.5 p-4">
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索消息、成员、附件或工具…"
          className="h-8 pr-8 pl-8 text-xs"
          autoFocus
        />
        {query && (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => setQuery("")}
            className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {filterOptions.map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border/80 bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="text-[11px] text-muted-foreground tabular-nums">
        {filtered.length > 0
          ? `共 ${filtered.length} 条记录（点击可定位原消息）`
          : "没有符合条件的记录"}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center text-xs text-muted-foreground">
          {messages.length === 0 ? "当前群聊暂无历史消息" : "试试更换关键词或筛选条件"}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((msg, idx) => {
            const prevDay = idx > 0 ? getDayKey(filtered[idx - 1].createdAt) : null;
            const currentDay = getDayKey(msg.createdAt);
            const showDateHeader = currentDay !== prevDay;
            const realToolCount = (msg.toolCalls ?? []).filter(
              (t) => t.kind !== "thinking" && t.kind !== "note"
            ).length;
            const summary =
              msg.content.trim() ||
              (msg.attachments && msg.attachments.length > 0
                ? `[发送了 ${msg.attachments.length} 个附件]`
                : realToolCount > 0
                  ? `[执行了 ${realToolCount} 个工具]`
                  : "[空白消息]");

            return (
              <Fragment key={msg.id}>
                {showDateHeader && (
                  <div className="pt-1.5 pb-0.5 text-[10.5px] font-medium text-muted-foreground">
                    {formatDatePillLabel(msg.createdAt)}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onJumpToMessage(msg.id)}
                  className="w-full rounded-xl border border-border/75 bg-background/85 px-3 py-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-accent/45"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          msg.senderKind === "agent" ? "bg-violet-500" : "bg-sky-500"
                        )}
                      />
                      <span className="truncate">{msg.senderName}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  </div>

                  <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                    {summary}
                  </p>

                  {((msg.attachments?.length ?? 0) > 0 ||
                    (msg.toolCalls?.length ?? 0) > 0 ||
                    Boolean(msg.thinking)) && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] text-muted-foreground/85">
                      {msg.thinking && (
                        <span className="inline-flex items-center gap-1 rounded bg-violet-500/10 px-1.5 py-0.5 text-violet-600 dark:text-violet-300">
                          <BrainIcon aria-hidden="true" className="size-2.5" />
                          含思考过程
                        </span>
                      )}
                      {realToolCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-sky-600 dark:text-sky-300">
                          <WrenchIcon aria-hidden="true" className="size-2.5" />
                          {realToolCount} 次工具调用
                        </span>
                      )}
                      {msg.attachments && msg.attachments.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-300">
                          <PaperclipIcon aria-hidden="true" className="size-2.5" />
                          {msg.attachments.length} 个附件
                        </span>
                      )}
                    </div>
                  )}
                </button>
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface RoomMembersViewProps {
  room: Room;
  workspaceAgents: CustomAgentItem[];
  workspaceMachines: RuntimeMachineItem[];
  workspaceMembers: WorkspaceMemberItem[];
  onAddMember: (input: AddRoomMemberInput) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab?: (section?: SettingsSection) => void;
  onTabChange: (tab: RoomSidePanelTab) => void;
}

function RoomMembersView({
  room,
  workspaceAgents,
  workspaceMachines,
  workspaceMembers,
  onAddMember,
  onOpenSettingsTab,
  onTabChange,
}: RoomMembersViewProps): ReactElement {
  const [query, setQuery] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const memberIds = useMemo(() => new Set(room.members.map((m) => m.id)), [room.members]);
  const memberAgentIds = useMemo(
    () => new Set(room.members.map((m) => m.agentId).filter(Boolean)),
    [room.members]
  );
  const memberRuntimeIds = useMemo(
    () => new Set(room.members.map((m) => m.runtimeId).filter(Boolean)),
    [room.members]
  );

  const q = query.trim().toLowerCase();

  const localRuntimeItems = useMemo(() => {
    const list: {
      runtimeId: string;
      displayName: string;
      machineName: string;
      brandHint: string | null;
      online: boolean;
      added: boolean;
    }[] = [];
    for (const machine of workspaceMachines) {
      if (machine.kind !== "local") continue;
      for (const rt of machine.runtimes) {
        const added = memberRuntimeIds.has(rt.id) || memberIds.has(`runtime-${rt.id}`);
        if (q && !`${rt.displayName} ${rt.provider} ${machine.name}`.toLowerCase().includes(q)) {
          continue;
        }
        list.push({
          runtimeId: rt.id,
          displayName: rt.displayName,
          machineName: machine.name,
          brandHint: getLocalCliBrandHint(rt.provider),
          online: machine.status === "online" && rt.status === "online",
          added,
        });
      }
    }
    return list;
  }, [workspaceMachines, memberRuntimeIds, memberIds, q]);

  const customAgentItems = useMemo(
    () =>
      workspaceAgents
        .filter((a) => !a.createdByUserId || a.shareStatus === "approved")
        .filter((a) => !q || `${a.name} ${a.handle} ${a.role}`.toLowerCase().includes(q))
        .map((a) => ({
          agent: a,
          added: memberIds.has(a.id) || memberAgentIds.has(a.id),
        })),
    [workspaceAgents, memberIds, memberAgentIds, q]
  );

  const humanItems = useMemo(
    () =>
      workspaceMembers
        .filter((m) => !q || `${m.name} ${m.handle}`.toLowerCase().includes(q))
        .map((m) => ({
          member: m,
          added: memberIds.has(m.userId),
        })),
    [workspaceMembers, memberIds, q]
  );

  const handleAdd = async (
    key: string,
    label: string,
    input: AddRoomMemberInput
  ): Promise<void> => {
    if (busyKey) return;
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await onAddMember(input);
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.error ?? `添加 ${label} 失败` });
      } else {
        setFeedback({ tone: "info", text: `已将「${label}」拉入群聊` });
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索本地节点、智能体或同事…"
          className="h-8 pr-8 pl-8 text-xs"
          autoFocus
        />
        {query && (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => setQuery("")}
            className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={cn(
            "rounded-lg border px-3 py-2 text-xs",
            feedback.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* 本地 CLI 智能体 */}
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">本地 CLI 智能体</div>
        {localRuntimeItems.length === 0 ? (
          <div className="rounded-xl border border-dashed px-3 py-3 text-xs text-muted-foreground">
            <p>{q ? "无匹配的本地运行时" : "暂无已连接的本地 CLI 节点"}</p>
            {!q && onOpenSettingsTab && (
              <button
                type="button"
                onClick={() => onOpenSettingsTab("runtimes")}
                className="mt-1.5 text-[11px] font-medium text-foreground underline underline-offset-2"
              >
                前往接入本地机器 →
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {localRuntimeItems.map((rt) => {
              const key = `rt:${rt.runtimeId}`;
              return (
                <div
                  key={rt.runtimeId}
                  className="flex items-center gap-2.5 rounded-xl border bg-background/85 px-2.5 py-2 text-xs"
                >
                  <div className="relative shrink-0">
                    <span className="flex size-7 items-center justify-center rounded-lg border bg-background">
                      <ProductBrandIcon hint={rt.brandHint} className="size-4" />
                    </span>
                    <span
                      className={cn(
                        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
                        rt.online ? "bg-emerald-500" : "bg-muted-foreground/45"
                      )}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">{rt.displayName}</div>
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      {rt.machineName} · {rt.online ? "在线" : "离线"}
                    </div>
                  </div>
                  {rt.added ? (
                    <Badge variant="secondary" className="h-6 shrink-0 px-2 text-[10.5px]">
                      已入群
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void handleAdd(key, rt.displayName, {
                          kind: "local_runtime",
                          runtimeId: rt.runtimeId,
                        })
                      }
                      className="h-6.5 shrink-0 gap-1 px-2 text-[11px]"
                    >
                      <PlusIcon aria-hidden="true" className="size-3" />
                      {busyKey === key ? "添加中" : "添加"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 自定义智能体 */}
      <div className="space-y-2 border-t pt-3.5">
        <div className="text-xs font-medium text-muted-foreground">自定义智能体</div>
        {customAgentItems.length === 0 ? (
          <div className="rounded-xl border border-dashed px-3 py-3 text-xs text-muted-foreground">
            {q ? "无匹配的自定义智能体" : "当前工作区暂无其他自定义智能体"}
          </div>
        ) : (
          <div className="space-y-1.5">
            {customAgentItems.map(({ agent, added }) => {
              const key = `agent:${agent.id}`;
              return (
                <div
                  key={agent.id}
                  className="flex items-center gap-2.5 rounded-xl border bg-background/85 px-2.5 py-2 text-xs"
                >
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-semibold",
                      getToneClass(agent.avatarTone)
                    )}
                  >
                    {agent.avatarText.slice(0, 2)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-foreground">{agent.name}</span>
                      <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                        @{agent.handle}
                      </span>
                    </div>
                    {agent.role && (
                      <div className="truncate text-[10.5px] text-muted-foreground">
                        {agent.role}
                      </div>
                    )}
                  </div>
                  {added ? (
                    <Badge variant="secondary" className="h-6 shrink-0 px-2 text-[10.5px]">
                      已入群
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void handleAdd(key, agent.name, {
                          kind: "custom_agent",
                          agentId: agent.id,
                        })
                      }
                      className="h-6.5 shrink-0 gap-1 px-2 text-[11px]"
                    >
                      <PlusIcon aria-hidden="true" className="size-3" />
                      {busyKey === key ? "添加中" : "添加"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 工作区协作者 */}
      <div className="space-y-2 border-t pt-3.5">
        <div>
          <div className="text-xs font-medium text-muted-foreground">工作区协作者</div>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground/80">
            邀请后对方即可看到并加入此群聊
          </p>
        </div>
        {humanItems.length === 0 ? (
          <div className="rounded-xl border border-dashed px-3 py-3 text-xs text-muted-foreground">
            {q ? "无匹配的工作区成员" : "暂无工作区成员"}
          </div>
        ) : (
          <div className="space-y-1.5">
            {humanItems.map(({ member, added }) => {
              const key = `human:${member.userId}`;
              return (
                <div
                  key={member.userId}
                  className="flex items-center gap-2.5 rounded-xl border bg-background/85 px-2.5 py-2 text-xs"
                >
                  <UserAvatar
                    name={member.name}
                    avatar={member.avatar}
                    avatarText={member.avatarText}
                    avatarTone={member.avatarTone}
                    decorative
                    className="size-7 shrink-0"
                    fallbackClassName="text-[10px]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">{member.name}</div>
                    <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                      @{member.handle}
                    </div>
                  </div>
                  {added ? (
                    <Badge variant="secondary" className="h-6 shrink-0 px-2 text-[10.5px]">
                      已入群
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void handleAdd(key, member.name, {
                          kind: "human",
                          userId: member.userId,
                        })
                      }
                      className="h-6.5 shrink-0 gap-1 px-2 text-[11px]"
                    >
                      <PlusIcon aria-hidden="true" className="size-3" />
                      {busyKey === key ? "添加中" : "添加"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t pt-3 text-center">
        <button
          type="button"
          onClick={() => onTabChange("settings")}
          className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          在「群设置」中管理当前群成员 ({room.members.length})
        </button>
      </div>
    </div>
  );
}

interface RoomSettingsViewProps {
  room: Room;
  currentUserId?: string;
  canManageRoom: boolean;
  canManageAnyRoom: boolean;
  canDeleteRoom: boolean;
  isBusy: boolean;
  workspaceMachines: RuntimeMachineItem[];
  onTabChange: (tab: RoomSidePanelTab) => void;
  onMentionMember: (member: RoomMember) => void;
  onRemoveMember: (memberId: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRoom: RoomSidePanelProps["onUpdateRoom"];
  onUpdateMyRoomPreferences: RoomSidePanelProps["onUpdateMyRoomPreferences"];
  onResetRoom: () => Promise<void>;
  onDeleteRoom: () => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

function RoomSettingsView({
  room,
  currentUserId,
  canManageRoom,
  canManageAnyRoom,
  canDeleteRoom,
  isBusy,
  workspaceMachines,
  onTabChange,
  onMentionMember,
  onRemoveMember,
  onUpdateRoom,
  onUpdateMyRoomPreferences,
  onResetRoom,
  onDeleteRoom,
  onClose,
}: RoomSettingsViewProps): ReactElement {
  const [name, setName] = useState(room.name);
  const [description, setDescription] = useState(room.description ?? "");
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [dirPickerOpen, setDirPickerOpen] = useState(false);
  const [copiedCloudDir, setCopiedCloudDir] = useState(false);

  const aiReplyMode: RoomAiReplyMode = room.aiReplyMode ?? "mention";
  const cloudRoomDir = `/kova/workspace/rooms/${room.id}`;
  const defaultLocalRoomDir = `~/.kova/workspaces/${room.workspaceId}/rooms/${room.id}`;
  const hasCustomLocalDir = Boolean(room.myLocalWorkingDirectory?.trim());
  const ownedLocalMachines = workspaceMachines.filter(
    (m) =>
      m.kind === "local" && (!m.ownerUserId || !currentUserId || m.ownerUserId === currentUserId)
  );

  const handleSaveBasic = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onUpdateRoom({
        name: name.trim(),
        description: description.trim() || null,
      });
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.error ?? "保存设置失败" });
      } else {
        setFeedback({ tone: "info", text: "群基本设置已更新" });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetConfirm = async (): Promise<void> => {
    if (isBusy || resetting) return;
    setResetting(true);
    setFeedback(null);
    try {
      await onResetRoom();
      setConfirmReset(false);
      setFeedback({ tone: "info", text: "已清空当前群聊对话记录与上下文" });
    } finally {
      setResetting(false);
    }
  };

  const handleDeleteConfirm = async (): Promise<void> => {
    if (!canDeleteRoom || deleting) return;
    setDeleting(true);
    setFeedback(null);
    try {
      const res = await onDeleteRoom();
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.error ?? "删除群聊失败" });
        setConfirmDelete(false);
      } else {
        onClose();
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5 p-4">
      {feedback && (
        <div
          className={cn(
            "rounded-lg border px-3 py-2 text-xs",
            feedback.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* 群名称与简介 */}
      <Form className="space-y-3" onSubmit={handleSaveBasic}>
        {!canManageRoom && (
          <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
            {room.isDefault
              ? "工作区默认群仅工作区管理员或所有者可编辑设置与管理成员。"
              : "仅群创建人或工作区管理员可修改群设置与清空上下文。"}
          </div>
        )}
        <Field>
          <FieldLabel>群聊名称</FieldLabel>
          <Input
            value={name}
            disabled={!canManageRoom}
            onChange={(e) => setName(e.target.value)}
            placeholder="输入群聊名称"
            required
          />
        </Field>
        <Field>
          <FieldLabel>群简介</FieldLabel>
          <Input
            value={description}
            disabled={!canManageRoom}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简要说明该群聊的协作主题"
          />
        </Field>
        {canManageRoom && (
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!name.trim() || saving}>
              {saving ? "保存中..." : "保存基本信息"}
            </Button>
          </div>
        )}
      </Form>

      {/* AI 回复策略 */}
      <div className="space-y-2 border-t pt-4">
        <div className="text-xs font-medium text-foreground">群内 AI 回复策略</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!canManageRoom}
            onClick={() => void onUpdateRoom({ aiReplyMode: "mention" })}
            className={cn(
              "flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
              aiReplyMode === "mention"
                ? "border-foreground bg-accent/60"
                : "border-border hover:bg-accent/30"
            )}
          >
            <span className="flex w-full items-center justify-between text-xs font-medium text-foreground">
              <span className="inline-flex items-center gap-1">
                <AtSignIcon aria-hidden="true" className="size-3.5" />仅 @ 提及
              </span>
              {aiReplyMode === "mention" && <CheckIcon aria-hidden="true" className="size-3" />}
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              @ 指定智能体时才介入
            </span>
          </button>

          <button
            type="button"
            disabled={!canManageRoom}
            onClick={() => void onUpdateRoom({ aiReplyMode: "auto" })}
            className={cn(
              "flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
              aiReplyMode === "auto"
                ? "border-foreground bg-accent/60"
                : "border-border hover:bg-accent/30"
            )}
          >
            <span className="flex w-full items-center justify-between text-xs font-medium text-foreground">
              <span className="inline-flex items-center gap-1">
                <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
                自动回复
              </span>
              {aiReplyMode === "auto" && <CheckIcon aria-hidden="true" className="size-3" />}
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              每条消息由默认智能体跟进
            </span>
          </button>
        </div>
      </div>

      {/* 工作目录与沙箱环境 */}
      <div className="space-y-2.5 border-t pt-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">工作目录与沙箱环境</span>
          <span className="text-[10.5px] text-muted-foreground">云端共享 · 本地个人隔离</span>
        </div>

        {/* Cloud Room Directory */}
        <div className="rounded-xl border border-border/80 bg-muted/20 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <CloudIcon aria-hidden="true" className="size-3.5 text-sky-600 dark:text-sky-400" />
              云端沙箱群目录
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(cloudRoomDir);
                setCopiedCloudDir(true);
                setTimeout(() => setCopiedCloudDir(false), 1500);
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {copiedCloudDir ? (
                <>
                  <CheckIcon aria-hidden="true" className="size-3 text-emerald-600" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <CopyIcon aria-hidden="true" className="size-3" />
                  <span>复制路径</span>
                </>
              )}
            </button>
          </div>
          <p
            className="mt-1 truncate font-mono text-[11px] text-foreground/85"
            title={cloudRoomDir}
          >
            {cloudRoomDir}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            建群时自动初始化，群内云端智能体产生的代码改动、共享文件与交付产物默认存于此目录。
          </p>
        </div>

        {/* Member-personal Local Directory for this Room */}
        <div className="rounded-xl border border-border/80 bg-background/85 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              {hasCustomLocalDir ? (
                <FolderGit2Icon aria-hidden="true" className="size-3.5 text-emerald-600" />
              ) : (
                <FolderIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              )}
              我的本群本地目录
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {hasCustomLocalDir && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    void onUpdateMyRoomPreferences({ localWorkingDirectory: null }).then((res) => {
                      if (!res.ok) {
                        setFeedback({ tone: "error", text: res.error ?? "恢复默认目录失败" });
                      } else {
                        setFeedback({ tone: "info", text: "已恢复使用默认本地隔离目录" });
                      }
                    });
                  }}
                  className="h-6 px-1.5 text-[11px] text-muted-foreground"
                >
                  恢复默认
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setDirPickerOpen(true)}
                className="h-6 px-2 text-[11px]"
              >
                {hasCustomLocalDir ? "更换目录" : "选择本地目录"}
              </Button>
            </div>
          </div>
          <p
            className="mt-1 truncate font-mono text-[11px] text-foreground/85"
            title={room.myLocalWorkingDirectory || defaultLocalRoomDir}
          >
            {room.myLocalWorkingDirectory || defaultLocalRoomDir}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {hasCustomLocalDir
              ? "仅对您本人在此群或二级会话中调用本地 CLI 时生效，不会暴露或影响其他群成员。"
              : "可选配置；未选择时将由本地 kova-runtime 自动初始化到工作区隔离目录下。"}
          </p>
        </div>
      </div>

      <LocalDirectoryPickerDialog
        open={dirPickerOpen}
        onOpenChange={setDirPickerOpen}
        title="配置本群我的本地工作目录"
        description="选择您在此群（及派生的二级会话）调用本地 CLI 节点时默认使用的本地代码仓库或文件夹。"
        machines={ownedLocalMachines}
        currentPath={room.myLocalWorkingDirectory ?? null}
        defaultHintPath={defaultLocalRoomDir}
        onConfirm={async (workingDirectory) => {
          const res = await onUpdateMyRoomPreferences({ localWorkingDirectory: workingDirectory });
          if (res.ok) {
            setFeedback({
              tone: "info",
              text: workingDirectory
                ? `已绑定本群本地工作目录：${workingDirectory}`
                : "已恢复使用默认本地隔离目录",
            });
          }
          return res;
        }}
      />

      {/* 原群空间概览内容：置顶公告摘要、群内智能体与协作成员 */}
      <RoomSettingsOverviewSection
        room={room}
        currentUserId={currentUserId}
        canManageRoom={canManageRoom}
        canManageAnyRoom={canManageAnyRoom}
        workspaceMachines={workspaceMachines}
        onTabChange={onTabChange}
        onMentionMember={onMentionMember}
        onRemoveMember={onRemoveMember}
      />

      {/* 会话维护 */}
      {canManageRoom && (
        <div className="space-y-2 border-t pt-4">
          <div className="text-xs font-medium text-foreground">会话维护</div>
          {confirmReset ? (
            <div className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/[0.07] p-3 text-xs">
              <p className="font-medium text-foreground">确定要清空全部消息与上下文吗？</p>
              <p className="text-[11px] text-muted-foreground">
                会保留群成员与设置，仅清空当前群聊历史记录与 AI 会话状态。
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={resetting}
                  onClick={() => setConfirmReset(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={resetting || isBusy}
                  onClick={() => void handleResetConfirm()}
                >
                  {resetting ? "清空中..." : "确认清空"}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy || resetting}
              onClick={() => setConfirmReset(true)}
              className="flex w-full items-center gap-2.5 rounded-xl border border-border/80 bg-background/85 px-3 py-2.5 text-left transition-colors hover:border-foreground/25 hover:bg-accent/40 disabled:opacity-50"
            >
              <RotateCcwIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-foreground">清空当前群聊上下文</div>
                <div className="text-[11px] text-muted-foreground">
                  保留成员与配置，重新开始对话
                </div>
              </div>
            </button>
          )}
        </div>
      )}

      {/* 危险操作 */}
      {!room.isDefault && canDeleteRoom && (
        <div className="space-y-2 border-t pt-4">
          <div className="text-xs font-medium text-destructive">危险操作</div>
          {confirmDelete ? (
            <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/[0.08] p-3 text-xs">
              <p className="font-medium text-destructive">确认永久删除「{room.name}」？</p>
              <p className="text-[11px] text-muted-foreground">删除后群消息与配置无法恢复。</p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={deleting}
                  onClick={() => void handleDeleteConfirm()}
                >
                  {deleting ? "删除中..." : "确认删除"}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              onClick={() => setConfirmDelete(true)}
              className="w-full gap-1.5"
            >
              <Trash2Icon aria-hidden="true" className="size-3.5" />
              删除此群聊
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function RoomSidePanel({
  tab,
  onTabChange,
  onClose,
  room,
  messages,
  tasks,
  sessionCountByTaskId,
  defaultAssigneeName,
  currentUserId,
  currentRole = "owner",
  canDeleteRoom,
  isBusy,
  workspaceAgents,
  workspaceMachines,
  workspaceMembers,
  onOpenTask,
  onCreateTask,
  onUpdateTaskStatus,
  onJumpToMessage,
  onMentionMember,
  onUpdateRoom,
  onUpdateMyRoomPreferences,
  onResetRoom,
  onDeleteRoom,
  onAddMember,
  onRemoveMember,
  onOpenSettingsTab,
}: RoomSidePanelProps): ReactElement {
  const [createOpen, setCreateOpen] = useState(false);
  const [createStatus, setCreateStatus] = useState<TaskStatus>("todo");

  const canManageAnyRoom = hasWorkspacePermission(currentRole, "room:manage_any");
  const canManageRoom = room.isDefault
    ? canManageAnyRoom
    : canManageAnyRoom || Boolean(currentUserId && room.createdByUserId === currentUserId);
  const currentWorkspaceMember = workspaceMembers.find((m) => m.userId === currentUserId);
  const taskActor = currentUserId
    ? {
        id: currentUserId,
        name: currentWorkspaceMember?.name,
        handle: currentWorkspaceMember?.handle,
      }
    : null;
  const canEditRoomTask = (task: TaskItem): boolean => canEditTask(currentRole, task, taskActor);

  const openCreateDialog = (status: TaskStatus = "todo"): void => {
    setCreateStatus(status);
    setCreateOpen(true);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background/80">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {tab !== "tasks" && (
            <button
              type="button"
              aria-label="返回本群任务"
              title="返回本群任务"
              onClick={() => onTabChange("tasks")}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            </button>
          )}
          <span className="flex shrink-0 items-center">{getTabIcon(tab)}</span>
          <h2 className="truncate text-xs font-semibold text-foreground">{TAB_TITLES[tab]}</h2>
          {tab === "tasks" && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
              {tasks.length}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {tab === "tasks" && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => openCreateDialog("todo")}
              className="h-6.5 gap-1 px-2 text-[11px]"
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              新建
            </Button>
          )}
          <button
            type="button"
            aria-label="收起右侧面板"
            title="收起右侧面板"
            onClick={onClose}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "tasks" && (
          <RoomTasksView
            roomName={room.name}
            tasks={tasks}
            sessionCountByTaskId={sessionCountByTaskId}
            canEditTask={canEditRoomTask}
            onOpenTask={onOpenTask}
            onUpdateTaskStatus={onUpdateTaskStatus}
            onRequestCreate={openCreateDialog}
          />
        )}
        {tab === "announcement" && (
          <RoomAnnouncementView
            key={`ann:${room.updatedAt}:${room.announcement ?? ""}`}
            room={room}
            canManageRoom={canManageRoom}
            onUpdateRoom={onUpdateRoom}
          />
        )}
        {tab === "history" && (
          <RoomHistoryView messages={messages} onJumpToMessage={onJumpToMessage} />
        )}
        {tab === "members" &&
          (canManageRoom ? (
            <RoomMembersView
              room={room}
              workspaceAgents={workspaceAgents}
              workspaceMachines={workspaceMachines}
              workspaceMembers={workspaceMembers}
              onAddMember={onAddMember}
              onOpenSettingsTab={onOpenSettingsTab}
              onTabChange={onTabChange}
            />
          ) : (
            <div className="p-4 text-xs text-muted-foreground">
              {room.isDefault
                ? "工作区默认群聊仅管理员或所有者可添加群成员或智能体。"
                : "仅群创建人或工作区管理员可向本群添加新成员或智能体。"}
            </div>
          ))}
        {tab === "settings" && (
          <RoomSettingsView
            key={`set:${room.id}:${room.updatedAt}`}
            room={room}
            currentUserId={currentUserId}
            canManageRoom={canManageRoom}
            canManageAnyRoom={canManageAnyRoom}
            canDeleteRoom={!room.isDefault && canDeleteRoom && canManageRoom}
            isBusy={isBusy}
            workspaceMachines={workspaceMachines}
            onTabChange={onTabChange}
            onMentionMember={onMentionMember}
            onRemoveMember={onRemoveMember}
            onUpdateRoom={onUpdateRoom}
            onUpdateMyRoomPreferences={onUpdateMyRoomPreferences}
            onResetRoom={onResetRoom}
            onDeleteRoom={onDeleteRoom}
            onClose={onClose}
          />
        )}
      </div>

      <TaskCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        status={createStatus}
        onStatusChange={setCreateStatus}
        defaultAssigneeName={defaultAssigneeName}
        currentUserId={currentUserId}
        workspaceMembers={workspaceMembers}
        roomName={room.name}
        onCreateTask={(input) => onCreateTask({ ...input, roomId: room.id })}
      />
    </div>
  );
}
