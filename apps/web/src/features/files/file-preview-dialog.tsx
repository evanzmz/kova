"use client";

import {
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  ImageIcon,
  Loader2Icon,
  SparklesIcon,
} from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { MarkdownContent } from "@/components/shared/markdown-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import {
  formatFileSize,
  isImageFile,
  isMarkdownFile,
  isPdfFile,
  isTextPreviewableFile,
} from "@/lib/file-upload";

export interface PreviewableFileRef {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  kind: "upload" | "artifact";
  sandboxPath: string;
  downloadUrl: string;
}

interface FilePreviewDialogProps {
  file: PreviewableFileRef | null;
  onClose: () => void;
}

export function FilePreviewDialog({ file, onClose }: FilePreviewDialogProps): ReactElement {
  const [fetched, setFetched] = useState<{
    fileId: string;
    content: string | null;
    error: string | null;
  } | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [rawViewFileId, setRawViewFileId] = useState<string | null>(null);

  const isImg = file ? isImageFile(file.mimeType, file.filename) : false;
  const isPdf = file ? isPdfFile(file.mimeType, file.filename) : false;
  const isMarkdown = file ? !isImg && isMarkdownFile(file.mimeType, file.filename) : false;
  const isText = file ? !isImg && isTextPreviewableFile(file.mimeType, file.filename) : false;

  const currentFileId = file?.id ?? null;
  const currentDownloadUrl = file?.downloadUrl ?? null;
  const showRawMarkdown = Boolean(currentFileId && rawViewFileId === currentFileId);

  useEffect(() => {
    if (!currentFileId || !currentDownloadUrl || !isText) {
      return;
    }

    let cancelled = false;

    fetch(currentDownloadUrl)
      .then(async (res) => {
        if (!res.ok) throw new Error(`加载预览失败 (${res.status})`);
        const raw = await res.text();
        if (!cancelled) {
          setFetched({
            fileId: currentFileId,
            content:
              raw.length > 200_000
                ? `${raw.slice(0, 200_000)}\n\n…（文件较长，已截断预览，请点击下载查看完整内容）`
                : raw,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFetched({
            fileId: currentFileId,
            content: null,
            error: err instanceof Error ? err.message : "加载预览失败",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentFileId, currentDownloadUrl, isText]);

  const matchedFetch = currentFileId && fetched?.fileId === currentFileId ? fetched : null;
  const loadingText = Boolean(currentFileId && isText && !matchedFetch);
  const textContent = matchedFetch?.content ?? null;
  const loadError = matchedFetch?.error ?? null;

  const handleCopySandboxPath = async (): Promise<void> => {
    if (!file) return;
    try {
      await navigator.clipboard.writeText(file.sandboxPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <Dialog open={Boolean(file)} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-3xl">
        {file && (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 pr-8">
                {isImg ? (
                  <ImageIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                ) : isText ? (
                  <FileCodeIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <FileTextIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <DialogTitle className="truncate text-base">{file.filename}</DialogTitle>
                <Badge
                  variant={file.kind === "artifact" ? "info" : "secondary"}
                  size="sm"
                  className="shrink-0 gap-1"
                >
                  {file.kind === "artifact" && (
                    <SparklesIcon aria-hidden="true" className="size-2.5" />
                  )}
                  {file.kind === "artifact" ? "交付产物" : "上传附件"}
                </Badge>
              </div>
              <DialogDescription className="flex flex-wrap items-center gap-2 text-xs">
                <span>{formatFileSize(file.size)}</span>
                <span>·</span>
                <span className="font-mono text-[11px]">{file.mimeType}</span>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => void handleCopySandboxPath()}
                  title="复制沙箱路径"
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <span className="max-w-[320px] truncate">{file.sandboxPath}</span>
                  {copiedPath ? (
                    <CheckIcon aria-hidden="true" className="size-3 text-emerald-600" />
                  ) : (
                    <CopyIcon aria-hidden="true" className="size-3 opacity-70" />
                  )}
                </button>
              </DialogDescription>
            </DialogHeader>

            <DialogPanel className="max-h-[65vh] overflow-auto">
              {isImg ? (
                <div className="flex items-center justify-center rounded-xl border bg-muted/30 p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={file.downloadUrl}
                    alt={file.filename}
                    className="max-h-[56vh] max-w-full rounded-lg object-contain"
                  />
                </div>
              ) : isPdf ? (
                <iframe
                  src={file.downloadUrl}
                  title={file.filename}
                  className="h-[58vh] w-full rounded-xl border bg-background"
                />
              ) : isText ? (
                loadingText ? (
                  <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                    <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                    <span>正在加载文件内容…</span>
                  </div>
                ) : loadError ? (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">
                    {loadError}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {isMarkdown && (
                      <div className="flex justify-end">
                        <SegmentedControl size="sm">
                          <SegmentedControlItem
                            data-checked={!showRawMarkdown ? "" : undefined}
                            onClick={() => setRawViewFileId(null)}
                          >
                            <EyeIcon aria-hidden="true" className="size-3.5" />
                            渲染预览
                          </SegmentedControlItem>
                          <SegmentedControlItem
                            data-checked={showRawMarkdown ? "" : undefined}
                            onClick={() => setRawViewFileId(currentFileId)}
                          >
                            <CodeIcon aria-hidden="true" className="size-3.5" />
                            源码
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    )}
                    {isMarkdown && !showRawMarkdown ? (
                      <div className="rounded-xl border bg-background p-5 text-foreground">
                        <MarkdownContent content={textContent ?? ""} variant="document" />
                      </div>
                    ) : (
                      <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground">
                        {textContent ?? ""}
                      </pre>
                    )}
                  </div>
                )
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-muted/20 py-14 text-center">
                  <FileIcon aria-hidden="true" className="size-8 text-muted-foreground/70" />
                  <p className="text-sm font-medium text-foreground">暂不支持在线预览此格式</p>
                  <p className="text-xs text-muted-foreground">
                    请点击下方按钮下载到本地查看，或让 Agent 在沙箱中分析。
                  </p>
                </div>
              )}
            </DialogPanel>

            <DialogFooter>
              <a
                href={file.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex"
              >
                <Button type="button" variant="outline" size="sm">
                  <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                  新窗口打开
                </Button>
              </a>
              <a
                href={`${file.downloadUrl}?download=1`}
                download={file.filename}
                className="inline-flex"
              >
                <Button type="button" size="sm">
                  <DownloadIcon aria-hidden="true" className="size-3.5" />
                  下载文件
                </Button>
              </a>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
