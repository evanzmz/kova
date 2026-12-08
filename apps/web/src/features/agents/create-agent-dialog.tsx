"use client";

import { BotIcon } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { CustomAgentItem } from "@/types/workbench";

const TONE_OPTIONS: readonly {
  value: CustomAgentItem["avatarTone"];
  label: string;
  swatchClass: string;
}[] = [
  { value: "violet", label: "紫罗兰", swatchClass: "bg-violet-500" },
  { value: "blue", label: "海蓝", swatchClass: "bg-blue-500" },
  { value: "emerald", label: "翠绿", swatchClass: "bg-emerald-500" },
  { value: "amber", label: "琥珀", swatchClass: "bg-amber-500" },
  { value: "neutral", label: "石墨", swatchClass: "bg-foreground" },
] as const;

interface CreateAgentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateAgent: (input: {
    name: string;
    handle?: string;
    role?: string;
    systemPrompt?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function CreateAgentDialog({
  open,
  onOpenChange,
  onCreateAgent,
}: CreateAgentDialogProps): ReactElement {
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [avatarTone, setAvatarTone] = useState<CustomAgentItem["avatarTone"]>("violet");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = (): void => {
    setName("");
    setHandle("");
    setRole("");
    setSystemPrompt("");
    setAvatarTone("violet");
    setError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await onCreateAgent({
        name: name.trim(),
        handle: handle.trim() || undefined,
        role: role.trim() || undefined,
        systemPrompt: systemPrompt.trim() || undefined,
        avatarTone,
      });
      if (!res.ok) {
        setError(res.error ?? "创建智能体失败");
        return;
      }
      resetForm();
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BotIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            <span>新建智能体</span>
          </DialogTitle>
          <DialogDescription>
            创建拥有专属角色定位与系统提示词的工作区智能体，创建后可直接一对一对话。
          </DialogDescription>
        </DialogHeader>
        <Form className="contents" onSubmit={handleSubmit}>
          <DialogPanel className="space-y-4">
            {error && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>智能体名称</FieldLabel>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：前端架构师"
                  required
                  autoFocus
                />
              </Field>
              <Field>
                <FieldLabel>标识 Handle（可选）</FieldLabel>
                <Input
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="例如：frontend-arch"
                />
              </Field>
            </div>

            <Field>
              <FieldLabel>角色简介（可选）</FieldLabel>
              <Input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="例如：专注 Next.js / TypeScript 架构评审与性能优化"
              />
            </Field>

            <Field>
              <FieldLabel>专属系统提示词（可选）</FieldLabel>
              <Textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="描述该智能体的专长、输出风格、行为规范或领域背景知识…"
                rows={4}
              />
            </Field>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground">头像主题色</div>
              <div className="flex items-center gap-2">
                {TONE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={option.label}
                    title={option.label}
                    onClick={() => setAvatarTone(option.value)}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full border transition-all",
                      avatarTone === option.value
                        ? "border-foreground ring-2 ring-foreground/20"
                        : "border-transparent hover:border-border"
                    )}
                  >
                    <span className={cn("size-4 rounded-full", option.swatchClass)} />
                  </button>
                ))}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button type="submit" disabled={!name.trim() || submitting}>
              {submitting ? "创建中..." : "创建并开始对话"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogPopup>
    </Dialog>
  );
}
