"use client";

import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderOpenIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type ReactElement,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { formatRelativeUpdate } from "@/lib/time-utils";
import {
  formatFileSize,
  isImageFile,
  isPdfFile,
  isTextPreviewableFile,
  uploadWorkspaceFileClient,
} from "@/lib/file-upload";
import { cn } from "@/lib/utils";
import type { Room, TaskItem, Workspace } from "@/types/workbench";
import {
  hasWorkspacePermission,
  type WorkspaceFileItem,
  type WorkspaceFileKind,
  type WorkspaceRole,
} from "@kova/protocol";
import { FilePreviewDialog, type PreviewableFileRef } from "./file-preview-dialog";

interface WorkspaceFilesPanelProps {
  workspace: Workspace;
  currentUserId?: string;
  currentRole?: WorkspaceRole;
  files: WorkspaceFileItem[];
  roomsById: Record<string, Room>;
  tasksById: Record<string, TaskItem>;
  onRefresh: () => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onOpenRoomTab: (roomId: string) => void;
  onOpenTaskTab: (task: TaskItem) => void;
}

function renderFileTypeIcon(mimeType: string, filename: string): ReactElement {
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

export function WorkspaceFilesPanel({
  workspace,
  currentUserId,
  currentRole = "owner",
  files,
  roomsById,
  tasksById,
  onRefresh,
  onDeleteFile,
  onOpenRoomTab,
  onOpenTaskTab,
}: WorkspaceFilesPanelProps): ReactElement {
  const canDeleteAnyFile = hasWorkspacePermission(currentRole, "file:delete_any");
  const canDeleteFile = (file: WorkspaceFileItem): boolean =>
    canDeleteAnyFile || Boolean(currentUserId && (!file.userId || file.userId === currentUserId));
  const [kindFilter, setKindFilter] = useState<WorkspaceFileKind | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewableFileRef | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);

  const counts = useMemo(() => {
    let uploads = 0;
    let artifacts = 0;
    let totalBytes = 0;
    for (const f of files) {
      if (f.kind === "artifact") artifacts += 1;
      else uploads += 1;
      totalBytes += f.size;
    }
    return { total: files.length, uploads, artifacts, totalBytes };
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (kindFilter !== "all" && file.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        file.filename.toLowerCase().includes(q) ||
        file.sandboxPath.toLowerCase().includes(q) ||
        file.mimeType.toLowerCase().includes(q)
      );
    });
  }, [files, kindFilter, searchQuery]);

  const handleUploadFiles = async (fileList: FileList | File[]): Promise<void> => {
    const list = Array.from(fileList).filter((f) => f.size > 0);
    if (list.length === 0) return;

    setUploadError(null);
    setUploadingCount((c) => c + list.length);

    try {
      for (const file of list) {
        try {
          await uploadWorkspaceFileClient({
            workspaceId: workspace.id,
            file,
          });
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : `上传 ${file.name} 失败`);
        } finally {
          setUploadingCount((c) => Math.max(0, c - 1));
        }
      }
      await onRefresh();
    } catch {
      // Handled per-file above
    }
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.target.files && event.target.files.length > 0) {
      void handleUploadFiles(event.target.files);
    }
    event.target.value = "";
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>): void => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>): void => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>): void => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      void handleUploadFiles(event.dataTransfer.files);
    }
  };

  const handleCopyPath = async (file: WorkspaceFileItem): Promise<void> => {
    try {
      await navigator.clipboard.writeText(file.sandboxPath);
      setCopiedId(file.id);
      setTimeout(() => setCopiedId((curr) => (curr === file.id ? null : curr)), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDelete = async (file: WorkspaceFileItem): Promise<void> => {
    if (deletingId) return;
    setDeletingId(file.id);
    try {
      await onDeleteFile(file.id);
    } finally {
      setDeletingId(null);
    }
  };

  const handleManualRefresh = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section
      aria-label="工作区文件"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {isDragging && (
        <div className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-foreground/40 bg-background/92 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-2 text-center">
            <UploadIcon aria-hidden="true" className="size-7 text-foreground" />
            <p className="text-sm font-medium text-foreground">
              松开上传文件到「{workspace.name}」
            </p>
            <p className="text-xs text-muted-foreground">
              将自动落盘至 /kova/workspace/uploads/，沙箱 Agent 可立即读取
            </p>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FolderOpenIcon aria-hidden="true" className="size-4.5 text-foreground" />
            <h1 className="text-base font-semibold tracking-tight text-foreground">工作区文件</h1>
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {counts.total} 个 · {formatFileSize(counts.totalBytes)}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            集中浏览团队上传附件（<code className="font-mono">/kova/workspace/uploads</code>）与
            Agent 交付产物（<code className="font-mono">/kova/workspace/artifacts</code>），支持
            RustFS S3 预签名直传与在线预览。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
            刷新
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={uploadingCount > 0}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadingCount > 0 ? (
              <>
                <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                上传中 ({uploadingCount})…
              </>
            ) : (
              <>
                <UploadIcon aria-hidden="true" className="size-3.5" />
                上传文件
              </>
            )}
          </Button>
        </div>
      </header>

      {/* Filter Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-6 py-2.5">
        <SegmentedControl size="sm">
          <SegmentedControlItem
            data-checked={kindFilter === "all" ? "" : undefined}
            onClick={() => setKindFilter("all")}
          >
            全部 ({counts.total})
          </SegmentedControlItem>
          <SegmentedControlItem
            data-checked={kindFilter === "upload" ? "" : undefined}
            onClick={() => setKindFilter("upload")}
          >
            上传附件 ({counts.uploads})
          </SegmentedControlItem>
          <SegmentedControlItem
            data-checked={kindFilter === "artifact" ? "" : undefined}
            onClick={() => setKindFilter("artifact")}
          >
            <SparklesIcon aria-hidden="true" className="size-3" />
            交付产物 ({counts.artifacts})
          </SegmentedControlItem>
        </SegmentedControl>

        <div className="relative w-full max-w-xs">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            size="sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索文件名、类型或沙箱路径…"
            className="ps-7"
          />
        </div>
      </div>

      {uploadError && (
        <div className="mx-6 mt-3 flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2 text-xs text-destructive">
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="ms-2 underline hover:opacity-80"
          >
            关闭
          </button>
        </div>
      )}

      {/* Files Grid / List */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto w-full max-w-5xl p-6">
          {filteredFiles.length === 0 ? (
            <Empty className="my-12 rounded-2xl border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderOpenIcon aria-hidden="true" className="size-5" />
                </EmptyMedia>
                <EmptyTitle>
                  {files.length === 0 ? "工作区暂无文件" : "没有匹配筛选条件的文件"}
                </EmptyTitle>
                <EmptyDescription>
                  {files.length === 0
                    ? "拖拽文件到此处、点击右上角上传，或在群聊 / 秘书 / 任务会话中粘贴截图和文档；Agent 写入 /kova/workspace/artifacts 的交付产物也会自动归档于此。"
                    : "试试切换分类筛选或清空搜索关键词。"}
                </EmptyDescription>
              </EmptyHeader>
              {files.length === 0 && (
                <EmptyContent>
                  <Button type="button" size="sm" onClick={() => fileInputRef.current?.click()}>
                    <UploadIcon aria-hidden="true" className="size-3.5" />
                    立即上传文件
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredFiles.map((file) => {
                const isImg = isImageFile(file.mimeType, file.filename);
                const canPreview =
                  isImg ||
                  isTextPreviewableFile(file.mimeType, file.filename) ||
                  isPdfFile(file.mimeType, file.filename);
                const linkedRoom = file.roomId ? roomsById[file.roomId] : undefined;
                const linkedTask = file.taskId ? tasksById[file.taskId] : undefined;

                return (
                  <div
                    key={file.id}
                    className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:border-foreground/25"
                  >
                    {/* Top Visual Thumbnail / Header */}
                    {isImg ? (
                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        className="relative h-36 w-full overflow-hidden border-b bg-muted/30"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={file.downloadUrl}
                          alt={file.filename}
                          loading="lazy"
                          className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                        <Badge
                          variant={file.kind === "artifact" ? "info" : "secondary"}
                          size="sm"
                          className="absolute top-2 left-2 backdrop-blur-xs"
                        >
                          {file.kind === "artifact" ? "交付产物" : "上传图片"}
                        </Badge>
                      </button>
                    ) : (
                      <div className="flex items-center justify-between border-b bg-muted/20 px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="flex size-8 items-center justify-center rounded-lg bg-background shadow-2xs ring-1 ring-border/70">
                            {renderFileTypeIcon(file.mimeType, file.filename)}
                          </span>
                          <Badge
                            variant={file.kind === "artifact" ? "info" : "secondary"}
                            size="sm"
                            className="gap-1"
                          >
                            {file.kind === "artifact" && (
                              <SparklesIcon aria-hidden="true" className="size-2.5" />
                            )}
                            {file.kind === "artifact" ? "交付产物" : "上传附件"}
                          </Badge>
                        </div>
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground uppercase">
                          {file.driver}
                        </span>
                      </div>
                    )}

                    {/* Metadata Body */}
                    <div className="flex flex-1 flex-col gap-2 p-3.5">
                      <div className="min-w-0">
                        <p
                          title={file.filename}
                          className="truncate text-sm font-medium text-foreground"
                        >
                          {file.filename}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                          <span>{formatFileSize(file.size)}</span>
                          <span>·</span>
                          <span>{formatRelativeUpdate(file.createdAt)}</span>
                        </p>
                      </div>

                      {/* Linked Room / Task Pills */}
                      {(linkedTask || linkedRoom) && (
                        <div className="flex flex-wrap gap-1.5">
                          {linkedTask && (
                            <button
                              type="button"
                              onClick={() => onOpenTaskTab(linkedTask)}
                              className="inline-flex max-w-full items-center gap-1 truncate rounded-md border bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <span className="font-mono font-medium">{linkedTask.code}</span>
                              <span className="truncate">{linkedTask.title}</span>
                            </button>
                          )}
                          {linkedRoom && (
                            <button
                              type="button"
                              onClick={() => onOpenRoomTab(linkedRoom.id)}
                              className="inline-flex max-w-full items-center gap-1 truncate rounded-md border bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <span>#{linkedRoom.name}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Sandbox Path Copy */}
                      <button
                        type="button"
                        onClick={() => void handleCopyPath(file)}
                        title="点击复制沙箱挂载路径"
                        className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-muted/30 px-2 py-1 text-left font-mono text-[10.5px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      >
                        <span className="min-w-0 flex-1 truncate">{file.sandboxPath}</span>
                        {copiedId === file.id ? (
                          <CheckIcon
                            aria-hidden="true"
                            className="size-3 shrink-0 text-emerald-600"
                          />
                        ) : (
                          <CopyIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                        )}
                      </button>

                      {/* Footer Actions */}
                      <div className="mt-auto flex items-center justify-between gap-1 pt-1">
                        <div className="flex items-center gap-1">
                          {canPreview && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => setPreviewFile(file)}
                            >
                              <EyeIcon aria-hidden="true" className="size-3" />
                              预览
                            </Button>
                          )}
                          <a
                            href={`${file.downloadUrl}?download=1`}
                            download={file.filename}
                            className="inline-flex"
                          >
                            <Button type="button" variant="ghost" size="xs">
                              <DownloadIcon aria-hidden="true" className="size-3" />
                              下载
                            </Button>
                          </a>
                        </div>

                        {canDeleteFile(file) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={deletingId === file.id}
                            aria-label={`删除 ${file.filename}`}
                            title="删除文件"
                            onClick={() => void handleDelete(file)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            {deletingId === file.id ? (
                              <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                            ) : (
                              <Trash2Icon aria-hidden="true" className="size-3" />
                            )}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ScrollArea>

      <FilePreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} />
    </section>
  );
}
