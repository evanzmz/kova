"use client";

import { type FormEvent, type ReactElement, useMemo, useState } from "react";
import type { WorkspaceMemberItem } from "@kova/protocol";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CreateTaskInput } from "@/stores/workbench-store";
import {
  TASK_COLUMNS,
  TASK_PRIORITIES,
  type Room,
  type TaskPriority,
  type TaskStatus,
} from "@/types/workbench";
import { TaskAssigneeSelect } from "./task-assignee-select";

const WORKSPACE_SCOPE_VALUE = "__workspace__";

const STATUS_SELECT_ITEMS = TASK_COLUMNS.map((col) => ({
  value: col.status,
  label: col.label,
}));

const PRIORITY_SELECT_ITEMS = TASK_PRIORITIES.map((p) => ({
  value: p.value,
  label: p.label,
}));

interface TaskCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: TaskStatus;
  onStatusChange: (status: TaskStatus) => void;
  defaultAssigneeName: string;
  currentUserId?: string;
  workspaceMembers: WorkspaceMemberItem[];
  roomName?: string;
  rooms?: Room[];
  defaultRoomId?: string;
  onCreateTask: (input: CreateTaskInput) => Promise<unknown>;
}

export function TaskCreateDialog({
  open,
  onOpenChange,
  status,
  onStatusChange,
  defaultAssigneeName,
  currentUserId,
  workspaceMembers,
  roomName,
  rooms,
  defaultRoomId = "",
  onCreateTask,
}: TaskCreateDialogProps): ReactElement {
  const defaultHumanMember = useMemo(
    () =>
      (currentUserId ? workspaceMembers.find((m) => m.userId === currentUserId) : undefined) ??
      workspaceMembers.find(
        (m) => m.name.trim().toLowerCase() === defaultAssigneeName.trim().toLowerCase()
      ) ??
      workspaceMembers[0],
    [workspaceMembers, currentUserId, defaultAssigneeName]
  );

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [selectedAssigneeUserId, setSelectedAssigneeUserId] = useState<string | null>(null);
  const [selectedRoomOverride, setSelectedRoomOverride] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedRoomId = selectedRoomOverride ?? defaultRoomId;
  const effectiveAssignee =
    (selectedAssigneeUserId
      ? workspaceMembers.find((m) => m.userId === selectedAssigneeUserId)
      : undefined) ?? defaultHumanMember;

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      setSelectedRoomOverride(null);
      setSelectedAssigneeUserId(null);
    }
    onOpenChange(nextOpen);
  };

  const scopeItems = useMemo(() => {
    const items = [{ value: WORKSPACE_SCOPE_VALUE, label: "整个工作区（全员可见）" }];
    for (const room of rooms ?? []) {
      items.push({
        value: room.id,
        label: room.isDefault ? `#${room.name}（默认群）` : `#${room.name}（仅群成员可见）`,
      });
    }
    return items;
  }, [rooms]);

  const showScopePicker = Array.isArray(rooms);
  const selectedScopeRoom = selectedRoomId
    ? rooms?.find((room) => room.id === selectedRoomId)
    : undefined;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!title.trim() || !effectiveAssignee || submitting) return;
    setSubmitting(true);
    try {
      await onCreateTask({
        title: title.trim(),
        description: description.trim() || undefined,
        status,
        priority,
        dueDate: dueDate || undefined,
        assigneeUserId: effectiveAssignee.userId,
        assigneeName: effectiveAssignee.name,
        ...(showScopePicker ? { roomId: selectedRoomId } : {}),
      });
      setTitle("");
      setDescription("");
      setPriority("medium");
      setDueDate("");
      setSelectedAssigneeUserId(null);
      setSelectedRoomOverride(null);
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建任务</DialogTitle>
          <DialogDescription>
            {roomName
              ? `将创建到群聊「${roomName}」，仅该群成员可见并协作。`
              : selectedScopeRoom
                ? `将归属群聊「${selectedScopeRoom.name}」，仅该群成员可见。`
                : "默认归属整个工作区，所有工作区成员均可见。"}
          </DialogDescription>
        </DialogHeader>
        <Form className="contents" onSubmit={handleSubmit}>
          <DialogPanel className="space-y-4">
            <Field>
              <FieldLabel>任务标题</FieldLabel>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：接入群聊流式工具调用展示"
                required
                autoFocus
              />
            </Field>
            {showScopePicker && (
              <Field>
                <FieldLabel>归属范围与可见性</FieldLabel>
                <Select
                  items={scopeItems}
                  value={selectedRoomId || WORKSPACE_SCOPE_VALUE}
                  onValueChange={(value) => {
                    setSelectedRoomOverride(!value || value === WORKSPACE_SCOPE_VALUE ? "" : value);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择任务归属范围" />
                  </SelectTrigger>
                  <SelectPopup>
                    {scopeItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>状态</FieldLabel>
                <Select
                  items={STATUS_SELECT_ITEMS}
                  value={status}
                  onValueChange={(value) => {
                    if (value) onStatusChange(value as TaskStatus);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择状态" />
                  </SelectTrigger>
                  <SelectPopup>
                    {STATUS_SELECT_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
              <Field>
                <FieldLabel>优先级</FieldLabel>
                <Select
                  items={PRIORITY_SELECT_ITEMS}
                  value={priority}
                  onValueChange={(value) => {
                    if (value) setPriority(value as TaskPriority);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择优先级" />
                  </SelectTrigger>
                  <SelectPopup>
                    {PRIORITY_SELECT_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>负责人（真人）</FieldLabel>
                <TaskAssigneeSelect
                  members={workspaceMembers}
                  valueUserId={effectiveAssignee?.userId}
                  fallbackName={defaultAssigneeName}
                  onSelectMember={(member) => setSelectedAssigneeUserId(member.userId)}
                />
              </Field>
              <Field>
                <FieldLabel>截止时间（可选）</FieldLabel>
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
            <p className="text-[11px] text-muted-foreground">
              任务仅支持指派给工作区内的真人成员；具体使用哪个 Agent
              执行，由真人负责人在任务中自行决定。
            </p>
            <Field>
              <FieldLabel>详细描述（可选）</FieldLabel>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="补充任务背景、验收标准或关联信息..."
                rows={3}
              />
            </Field>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button type="submit" disabled={!title.trim() || submitting}>
              {submitting ? "保存中..." : "创建任务"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogPopup>
    </Dialog>
  );
}
