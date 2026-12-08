"use client";

import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileTextIcon,
  Link2Icon,
  PlayIcon,
  StickyNoteIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useState } from "react";
import { Button } from "@/components/ui/button";
import { MarkdownContent } from "@/components/shared/markdown-content";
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
import { cn } from "@/lib/utils";
import type { TaskAsset, TaskAssetKind } from "@/types/workbench";

export const ASSET_KIND_LABEL: Record<TaskAssetKind, string> = {
  file: "文件",
  snippet: "片段",
  note: "笔记",
  link: "链接",
};

const ASSET_KIND_OPTIONS: readonly { value: TaskAssetKind; label: string }[] = [
  { value: "note", label: "笔记 / 结论" },
  { value: "link", label: "外部链接" },
  { value: "file", label: "文件路径" },
] as const;

export function AssetKindIcon({
  kind,
  className,
}: {
  kind: TaskAssetKind;
  className?: string;
}): ReactElement {
  const base = cn("size-4 shrink-0", className);
  switch (kind) {
    case "file":
      return (
        <FileCode2Icon aria-hidden="true" className={cn(base, "text-sky-600 dark:text-sky-400")} />
      );
    case "snippet":
      return (
        <FileTextIcon
          aria-hidden="true"
          className={cn(base, "text-violet-600 dark:text-violet-400")}
        />
      );
    case "note":
      return (
        <StickyNoteIcon
          aria-hidden="true"
          className={cn(base, "text-amber-600 dark:text-amber-400")}
        />
      );
    case "link":
      return (
        <Link2Icon
          aria-hidden="true"
          className={cn(base, "text-emerald-600 dark:text-emerald-400")}
        />
      );
  }
}

interface TaskAddAssetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddAsset: (input: {
    kind: TaskAssetKind;
    title: string;
    pathOrUrl?: string;
    content?: string;
  }) => Promise<TaskAsset | null>;
}

export function TaskAddAssetDialog({
  open,
  onOpenChange,
  onAddAsset,
}: TaskAddAssetDialogProps): ReactElement {
  const [assetKind, setAssetKind] = useState<TaskAssetKind>("note");
  const [assetTitle, setAssetTitle] = useState("");
  const [assetPathOrUrl, setAssetPathOrUrl] = useState("");
  const [assetContent, setAssetContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!assetTitle.trim() || submitting) return;
    setSubmitting(true);
    try {
      const created = await onAddAsset({
        kind: assetKind,
        title: assetTitle.trim(),
        pathOrUrl: assetPathOrUrl.trim() || undefined,
        content: assetContent.trim() || undefined,
      });
      if (created) {
        setAssetTitle("");
        setAssetPathOrUrl("");
        setAssetContent("");
        setAssetKind("note");
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>添加任务资产</DialogTitle>
          <DialogDescription>
            将关键设计结论、参考文档链接或相关代码路径沉淀到当前任务中。
          </DialogDescription>
        </DialogHeader>
        <Form className="contents" onSubmit={handleSubmit}>
          <DialogPanel className="space-y-4">
            <Field>
              <FieldLabel>资产类型</FieldLabel>
              <Select
                items={ASSET_KIND_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                value={assetKind}
                onValueChange={(value) => {
                  if (value === "note" || value === "link" || value === "file") {
                    setAssetKind(value);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {ASSET_KIND_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field>
              <FieldLabel>标题</FieldLabel>
              <Input
                value={assetTitle}
                onChange={(e) => setAssetTitle(e.target.value)}
                placeholder={
                  assetKind === "link"
                    ? "例如：RFC 接口规范文档"
                    : assetKind === "file"
                      ? "例如：workbench-store.ts"
                      : "例如：性能优化关键结论"
                }
                required
                autoFocus
              />
            </Field>

            {(assetKind === "link" || assetKind === "file") && (
              <Field>
                <FieldLabel>{assetKind === "link" ? "链接地址" : "文件路径"}</FieldLabel>
                <Input
                  value={assetPathOrUrl}
                  onChange={(e) => setAssetPathOrUrl(e.target.value)}
                  placeholder={
                    assetKind === "link" ? "https://..." : "src/features/tasks/task-board-panel.tsx"
                  }
                />
              </Field>
            )}

            <Field>
              <FieldLabel>内容 / 备注（可选）</FieldLabel>
              <Textarea
                value={assetContent}
                onChange={(e) => setAssetContent(e.target.value)}
                placeholder="补充详细内容、摘要或代码片段..."
                rows={4}
              />
            </Field>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button type="submit" disabled={!assetTitle.trim() || submitting}>
              {submitting ? "保存中..." : "保存资产"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogPopup>
    </Dialog>
  );
}

interface TaskAssetPreviewDialogProps {
  asset: TaskAsset | null;
  sessionTitleById: Record<string, string>;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
}

export function TaskAssetPreviewDialog({
  asset,
  sessionTitleById,
  onClose,
  onOpenSession,
}: TaskAssetPreviewDialogProps): ReactElement {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const isCopied = Boolean(asset && copiedId === asset.id);

  const handleCopy = async (target: TaskAsset): Promise<void> => {
    const text = target.content || target.pathOrUrl || target.title;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(target.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === target.id ? null : prev));
      }, 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <Dialog
      open={Boolean(asset)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        {asset && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <AssetKindIcon kind={asset.kind} className="size-4" />
                <span className="truncate">{asset.title}</span>
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2 text-xs">
                <span>类型：{ASSET_KIND_LABEL[asset.kind]}</span>
                {asset.sourceTool && <span>· 来源工具：{asset.sourceTool}</span>}
                {asset.sessionId && sessionTitleById[asset.sessionId] && (
                  <span>· 来源：{sessionTitleById[asset.sessionId]}</span>
                )}
                <span>· {new Date(asset.createdAt).toLocaleString("zh-CN")}</span>
              </DialogDescription>
            </DialogHeader>

            <DialogPanel className="space-y-3">
              {asset.pathOrUrl && (
                <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
                  <span className="truncate">{asset.pathOrUrl}</span>
                  {/^(https?:\/\/|\/api\/files\/)/i.test(asset.pathOrUrl) && (
                    <a
                      href={asset.pathOrUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-sans text-xs text-primary hover:underline"
                    >
                      打开 / 下载
                      <ExternalLinkIcon aria-hidden="true" className="size-3" />
                    </a>
                  )}
                </div>
              )}

              {asset.content ? (
                asset.kind === "file" && !/\.(md|markdown|mdx)$/i.test(asset.pathOrUrl ?? "") ? (
                  <pre className="max-h-[380px] overflow-y-auto rounded-lg border bg-muted/25 p-3.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground">
                    {asset.content}
                  </pre>
                ) : (
                  <div className="max-h-[380px] overflow-y-auto rounded-lg border bg-muted/25 p-3.5 text-foreground">
                    <MarkdownContent content={asset.content} variant="compact" />
                  </div>
                )
              ) : (
                !asset.pathOrUrl && (
                  <p className="text-xs text-muted-foreground">该资产暂无更多详细内容。</p>
                )
              )}
            </DialogPanel>

            <DialogFooter>
              {asset.sessionId && sessionTitleById[asset.sessionId] && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="me-auto gap-1.5"
                  onClick={() => {
                    const targetSessionId = asset.sessionId;
                    onClose();
                    if (targetSessionId) {
                      onOpenSession(targetSessionId);
                    }
                  }}
                >
                  <PlayIcon aria-hidden="true" className="size-3 fill-current" />
                  打开来源会话
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => void handleCopy(asset)}
              >
                {isCopied ? (
                  <>
                    <CheckIcon aria-hidden="true" className="size-3.5 text-emerald-600" />
                    已复制
                  </>
                ) : (
                  <>
                    <CopyIcon aria-hidden="true" className="size-3.5" />
                    复制内容
                  </>
                )}
              </Button>

              <DialogClose render={<Button type="button" size="sm" />}>关闭</DialogClose>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
