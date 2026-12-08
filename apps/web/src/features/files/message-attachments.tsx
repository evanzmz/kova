"use client";

import {
  DownloadIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  SparklesIcon,
} from "lucide-react";
import { type ReactElement, useState } from "react";
import { formatFileSize, isImageFile, isPdfFile, isTextPreviewableFile } from "@/lib/file-upload";
import { cn } from "@/lib/utils";
import type { MessageAttachment } from "@kova/protocol";
import { FilePreviewDialog, type PreviewableFileRef } from "./file-preview-dialog";

interface MessageAttachmentsProps {
  attachments?: MessageAttachment[];
  align?: "start" | "end";
  className?: string;
}

function renderDocIcon(mimeType: string, filename: string): ReactElement {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".xlsx")) {
    return <FileSpreadsheetIcon aria-hidden="true" className="size-4 text-emerald-600" />;
  }
  if (/\.(ts|tsx|js|jsx|py|go|rs|json|ya?ml|sql|html|css|sh)$/.test(lower)) {
    return <FileCodeIcon aria-hidden="true" className="size-4 text-blue-600" />;
  }
  if (isTextPreviewableFile(mimeType, filename) || isPdfFile(mimeType, filename)) {
    return <FileTextIcon aria-hidden="true" className="size-4 text-amber-600" />;
  }
  return <FileIcon aria-hidden="true" className="size-4 text-muted-foreground" />;
}

export function MessageAttachments({
  attachments,
  align = "start",
  className,
}: MessageAttachmentsProps): ReactElement | null {
  const [previewFile, setPreviewFile] = useState<PreviewableFileRef | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const images = attachments.filter((att) => isImageFile(att.mimeType, att.filename));
  const files = attachments.filter((att) => !isImageFile(att.mimeType, att.filename));

  const openPreview = (att: MessageAttachment): void => {
    setPreviewFile({
      id: att.fileId,
      filename: att.filename,
      mimeType: att.mimeType,
      size: att.size,
      kind: att.kind,
      sandboxPath: att.sandboxPath,
      downloadUrl: att.downloadUrl,
    });
  };

  return (
    <>
      <div
        className={cn(
          "flex flex-col gap-2",
          align === "end" ? "items-end" : "items-start",
          className
        )}
      >
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {images.map((img) => (
              <button
                key={img.fileId}
                type="button"
                onClick={() => openPreview(img)}
                title={`点击查看大图 · ${img.filename}`}
                className="group relative overflow-hidden rounded-xl border border-border/80 bg-background/80 text-left transition-all hover:border-foreground/30 hover:shadow-xs"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.downloadUrl}
                  alt={img.filename}
                  loading="lazy"
                  className="max-h-52 max-w-[260px] object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                />
                <div className="flex items-center justify-between gap-2 border-t bg-background/90 px-2.5 py-1 text-[11px] text-muted-foreground">
                  <span className="max-w-[180px] truncate font-medium text-foreground/90">
                    {img.filename}
                  </span>
                  <span className="shrink-0 tabular-nums">{formatFileSize(img.size)}</span>
                </div>
              </button>
            ))}
          </div>
        )}

        {files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {files.map((file) => {
              const previewable =
                isTextPreviewableFile(file.mimeType, file.filename) ||
                isPdfFile(file.mimeType, file.filename);
              return (
                <div
                  key={file.fileId}
                  className={cn(
                    "flex max-w-[300px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors",
                    file.kind === "artifact"
                      ? "border-blue-500/25 bg-blue-500/[0.04] dark:bg-blue-500/[0.08]"
                      : "border-border/80 bg-background/90"
                  )}
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70">
                    {renderDocIcon(file.mimeType, file.filename)}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">
                        {file.filename}
                      </span>
                      {file.kind === "artifact" && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-blue-500/15 px-1 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
                          <SparklesIcon aria-hidden="true" className="size-2.5" />
                          产物
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {formatFileSize(file.size)}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {previewable && (
                      <button
                        type="button"
                        onClick={() => openPreview(file)}
                        aria-label={`预览 ${file.filename}`}
                        title="在线预览"
                        className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <EyeIcon aria-hidden="true" className="size-3.5" />
                      </button>
                    )}
                    <a
                      href={`${file.downloadUrl}?download=1`}
                      download={file.filename}
                      aria-label={`下载 ${file.filename}`}
                      title="下载文件"
                      className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <DownloadIcon aria-hidden="true" className="size-3.5" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <FilePreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} />
    </>
  );
}
