"use client";

import { type FormEvent, type ReactElement, useState } from "react";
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
  type TaskPriority,
  type TaskStatus,
} from "@/types/workbench";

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
  roomName?: string;
  onCreateTask: (input: CreateTaskInput) => Promise<unknown>;
}

export function TaskCreateDialog({
  open,
  onOpenChange,
  status,
  onStatusChange,
  defaultAssigneeName,
  roomName,
  onCreateTask,
}: TaskCreateDialogProps): ReactElement {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assignee, setAssignee] = useState(defaultAssigneeName);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreateTask({
        title: title.trim(),
        description: description.trim() || undefined,
        status,
        priority,
        dueDate: dueDate || undefined,
        assigneeName: assignee.trim() || defaultAssigneeName,
      });
      setTitle("");
      setDescription("");
      setPriority("medium");
      setDueDate("");
      setAssignee(defaultAssigneeName);
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建任务</DialogTitle>
          <DialogDescription>
            {roomName
              ? `将创建到群聊「${roomName}」并同步给工作区成员。`
              : "创建后会立即同步给工作区成员并显示在对应视图中。"}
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
                <FieldLabel>负责人</FieldLabel>
                <Input
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  placeholder={defaultAssigneeName}
                />
              </Field>
              <Field>
                <FieldLabel>截止时间（可选）</FieldLabel>
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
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
