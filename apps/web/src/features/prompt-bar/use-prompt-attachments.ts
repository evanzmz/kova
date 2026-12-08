"use client";

import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isImageFile, uploadWorkspaceFileClient } from "@/lib/file-upload";
import type { MessageAttachment } from "@kova/protocol";

export interface PendingUploadItem {
  localId: string;
  filename: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  attachment?: MessageAttachment;
}

interface UsePromptAttachmentsParams {
  workspaceId?: string;
  uploadContext?: {
    roomId?: string;
    taskId?: string;
    sessionId?: string;
    visibilityScope?: "workspace" | "personal";
  };
  disabled: boolean;
  isBusy: boolean;
  allowSendWhileBusy: boolean;
}

export function usePromptAttachments({
  workspaceId,
  uploadContext,
  disabled,
  isBusy,
  allowSendWhileBusy,
}: UsePromptAttachmentsParams) {
  const [pendingUploads, setPendingUploads] = useState<PendingUploadItem[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const canAttach = Boolean(workspaceId);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const readyAttachments = useMemo(
    () =>
      pendingUploads
        .filter((item) => item.status === "ready" && item.attachment)
        .map((item) => item.attachment as MessageAttachment),
    [pendingUploads]
  );

  const uploadingAttachments = pendingUploads.some((item) => item.status === "uploading");

  const enqueueFiles = (fileList: FileList | File[]): void => {
    if (!workspaceId || disabled) return;
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (files.length === 0) return;

    for (const file of files) {
      const localId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const isImg = isImageFile(file.type, file.name);
      const previewUrl = isImg ? URL.createObjectURL(file) : undefined;
      if (previewUrl) {
        previewUrlsRef.current.add(previewUrl);
      }

      setPendingUploads((prev) => [
        ...prev,
        {
          localId,
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          previewUrl,
          status: "uploading",
        },
      ]);

      void uploadWorkspaceFileClient({
        workspaceId,
        file,
        roomId: uploadContext?.roomId,
        taskId: uploadContext?.taskId,
        sessionId: uploadContext?.sessionId,
        visibilityScope: uploadContext?.visibilityScope,
      })
        .then((saved) => {
          setPendingUploads((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    status: "ready",
                    attachment: {
                      fileId: saved.id,
                      filename: saved.filename,
                      mimeType: saved.mimeType,
                      size: saved.size,
                      kind: saved.kind,
                      sandboxPath: saved.sandboxPath,
                      downloadUrl: saved.downloadUrl,
                    },
                  }
                : item
            )
          );
        })
        .catch((err) => {
          setPendingUploads((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    status: "error",
                    error: err instanceof Error ? err.message : "上传失败",
                  }
                : item
            )
          );
        });
    }
  };

  const removePendingUpload = (localId: string): void => {
    setPendingUploads((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.localId !== localId);
    });
  };

  const clearPendingUploads = (): void => {
    setPendingUploads((prev) => {
      for (const item of prev) {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
          previewUrlsRef.current.delete(item.previewUrl);
        }
      }
      return [];
    });
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.target.files && event.target.files.length > 0) {
      enqueueFiles(event.target.files);
    }
    event.target.value = "";
  };

  const handlePasteCapture = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (!canAttach || disabled || (isBusy && !allowSendWhileBusy)) return;
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      enqueueFiles(files);
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (!canAttach || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!canAttach || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!canAttach) return;
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (!canAttach || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      enqueueFiles(event.dataTransfer.files);
    }
  };

  return {
    canAttach,
    pendingUploads,
    readyAttachments,
    uploadingAttachments,
    isDraggingFiles,
    removePendingUpload,
    clearPendingUploads,
    handleFileInputChange,
    handlePasteCapture,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}
