import type { PresignedUploadPlan, WorkspaceFileItem } from "@kova/protocol";

const PRESIGN_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MiB
const MAX_DIRECT_FALLBACK_BYTES = 25 * 1024 * 1024; // 25 MiB

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function isImageFile(mimeType: string, filename?: string): boolean {
  const lowerMime = (mimeType || "").toLowerCase();
  if (lowerMime.startsWith("image/")) return true;
  if (!filename) return false;
  return /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(filename);
}

export function isTextPreviewableFile(mimeType: string, filename?: string): boolean {
  const lowerMime = (mimeType || "").toLowerCase();
  if (
    lowerMime.startsWith("text/") ||
    lowerMime.includes("json") ||
    lowerMime.includes("xml") ||
    lowerMime.includes("yaml") ||
    lowerMime.includes("javascript") ||
    lowerMime.includes("typescript") ||
    lowerMime.includes("sql")
  ) {
    return true;
  }
  if (!filename) return false;
  return /\.(md|markdown|txt|log|csv|tsv|json|ya?ml|toml|xml|html?|css|scss|jsx?|tsx?|mjs|cjs|py|go|rs|java|c|cpp|h|sh|bash|zsh|sql|env|ini|conf)$/i.test(
    filename
  );
}

export function isMarkdownFile(mimeType: string, filename?: string): boolean {
  const lowerMime = (mimeType || "").toLowerCase();
  if (lowerMime.includes("markdown")) return true;
  return Boolean(filename && /\.(md|markdown|mdx)$/i.test(filename));
}

export function isPdfFile(mimeType: string, filename?: string): boolean {
  if ((mimeType || "").toLowerCase().includes("pdf")) return true;
  return Boolean(filename && /\.pdf$/i.test(filename));
}

async function uploadDirect(params: {
  workspaceId: string;
  file: File;
  roomId?: string;
  taskId?: string;
  sessionId?: string;
  visibilityScope?: "workspace" | "personal";
}): Promise<WorkspaceFileItem> {
  const form = new FormData();
  form.set("workspaceId", params.workspaceId);
  if (params.roomId) form.set("roomId", params.roomId);
  if (params.taskId) form.set("taskId", params.taskId);
  if (params.sessionId) form.set("sessionId", params.sessionId);
  if (params.visibilityScope) form.set("visibilityScope", params.visibilityScope);
  form.set("file", params.file);

  const res = await fetch("/api/files/upload", {
    method: "POST",
    body: form,
  });
  const payload = (await res.json().catch(() => ({}))) as {
    file?: WorkspaceFileItem;
    error?: string;
  };
  if (!res.ok || !payload.file) {
    throw new Error(payload.error || `上传失败 (${res.status})`);
  }
  return payload.file;
}

/**
 * Smart workspace file uploader:
 * - Files <= 5 MiB: direct `POST /api/files/upload`
 * - Files > 5 MiB: tries S3/RustFS presigned PUT (`POST /api/files/presign` -> PUT -> `POST /api/files/complete`),
 *   falling back to direct upload when `local-fs` is active or browser CORS blocks direct PUT (<= 25 MiB).
 */
export async function uploadWorkspaceFileClient(params: {
  workspaceId: string;
  file: File;
  roomId?: string;
  taskId?: string;
  sessionId?: string;
  visibilityScope?: "workspace" | "personal";
}): Promise<WorkspaceFileItem> {
  const { workspaceId, file, roomId, taskId, sessionId, visibilityScope } = params;

  if (file.size <= PRESIGN_THRESHOLD_BYTES) {
    return uploadDirect({ workspaceId, file, roomId, taskId, sessionId, visibilityScope });
  }

  try {
    const presignRes = await fetch("/api/files/presign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        roomId,
        taskId,
        sessionId,
        visibilityScope,
      }),
    });
    const presignData = (await presignRes.json().catch(() => ({}))) as {
      plan?: PresignedUploadPlan;
      error?: string;
    };
    if (!presignRes.ok || !presignData.plan) {
      throw new Error(presignData.error || "无法申请预签名上传地址");
    }

    const { plan } = presignData;
    if (plan.mode === "presigned-put") {
      const putRes = await fetch(plan.uploadUrl, {
        method: "PUT",
        headers: plan.headers,
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`对象存储直传失败 (${putRes.status})`);
      }

      const completeRes = await fetch("/api/files/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          fileId: plan.fileId,
          storageKey: plan.storageKey,
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          roomId,
          taskId,
          sessionId,
        }),
      });
      const completeData = (await completeRes.json().catch(() => ({}))) as {
        file?: WorkspaceFileItem;
        error?: string;
      };
      if (!completeRes.ok || !completeData.file) {
        throw new Error(completeData.error || "确认上传文件失败");
      }
      return completeData.file;
    }
  } catch (err) {
    if (file.size > MAX_DIRECT_FALLBACK_BYTES) {
      throw err instanceof Error ? err : new Error("大文件预签名上传失败");
    }
  }

  return uploadDirect({ workspaceId, file, roomId, taskId, sessionId, visibilityScope });
}
