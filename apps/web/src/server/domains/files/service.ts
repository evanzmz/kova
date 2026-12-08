import { randomUUID } from "node:crypto";
import path from "node:path";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import type {
  MessageAttachment,
  PresignedUploadPlan,
  WorkspaceFileItem,
  WorkspaceFileKind,
} from "@kova/protocol";
import { resolveActiveSandboxDriver } from "@kova/sandbox";
import {
  DEFAULT_LOCAL_USER_ID,
  ensureTenantDirectories,
  getKovaDataDir,
  getStorage,
  LocalFsStorage,
  normalizeStorageKey,
  resolveWorkspaceArtifactKey,
  resolveWorkspaceUploadKey,
  type StorageEntryStat,
  workspaceArtifactsPrefix,
  workspaceFilesPrefix,
  workspaceUploadsPrefix,
} from "@kova/storage";
import {
  bindFilesToContext,
  deleteWorkspaceFileRecord,
  findArtifactByRunAndPath,
  getWorkspaceFileById,
  insertWorkspaceFileRecord,
  listWorkspaceFilesByIds,
  listWorkspaceFilesByRunId,
  listWorkspaceFilesByWorkspace,
  toMessageAttachment,
} from "./repo";

export {
  bindFilesToContext,
  getWorkspaceFileById,
  listWorkspaceFilesByIds,
  listWorkspaceFilesByRunId,
  listWorkspaceFilesByWorkspace,
  toMessageAttachment,
};

export class WorkspaceFileError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "WorkspaceFileError";
    this.statusCode = statusCode;
  }
}

const MAX_DIRECT_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_PRESIGNED_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MiB
const MAX_PODMAN_MIRROR_BYTES = 50 * 1024 * 1024; // 50 MiB

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".ts": "text/typescript; charset=utf-8",
  ".tsx": "text/typescript; charset=utf-8",
  ".jsx": "text/javascript; charset=utf-8",
  ".py": "text/x-python; charset=utf-8",
  ".sh": "text/x-shellscript; charset=utf-8",
  ".sql": "application/sql; charset=utf-8",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",
};

export function inferMimeType(filename: string, provided?: string | null): string {
  const cleanProvided = provided?.trim();
  if (cleanProvided && cleanProvided !== "application/octet-stream") {
    return cleanProvided;
  }
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? cleanProvided ?? "application/octet-stream";
}

function shouldMirrorPodmanLocalFs(): boolean {
  return resolveActiveSandboxDriver() === "podman" && getStorage().driver === "s3";
}

async function mirrorWriteToPodmanVolume(storageKey: string, data: Buffer | string): Promise<void> {
  if (!shouldMirrorPodmanLocalFs()) return;
  try {
    const localFs = new LocalFsStorage(getKovaDataDir());
    await localFs.writeFile(storageKey, data);
  } catch (err) {
    console.warn(
      "[kova-files] Failed to mirror file to Podman local volume:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

async function mirrorDeleteFromPodmanVolume(storageKey: string): Promise<void> {
  if (!shouldMirrorPodmanLocalFs()) return;
  try {
    const localFs = new LocalFsStorage(getKovaDataDir());
    await localFs.deleteFile(storageKey);
  } catch {
    // Non-fatal mirror cleanup
  }
}

function computeSandboxUploadPath(workspaceId: string, storageKey: string): string {
  const uploadsPrefix = `${workspaceUploadsPrefix(workspaceId)}/`;
  const relative = storageKey.startsWith(uploadsPrefix)
    ? storageKey.slice(uploadsPrefix.length)
    : storageKey;
  return `/kova/workspace/uploads/${relative}`;
}

/**
 * Direct upload for small/medium files (<= 25 MiB).
 * Writes to `@kova/storage` (RustFS S3 or local-fs), mirrors to Podman bind-mount when active,
 * records metadata in PostgreSQL `files`, and broadcasts `file_added`.
 */
export async function uploadWorkspaceFile(params: {
  workspaceId: string;
  userId?: string;
  filename: string;
  mimeType?: string;
  data: Buffer;
  roomId?: string;
  taskId?: string;
  sessionId?: string;
}): Promise<WorkspaceFileItem> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const filename = params.filename.trim() || "file";

  if (!workspaceId) {
    throw new WorkspaceFileError("缺少 workspaceId", 400);
  }
  if (params.data.byteLength === 0) {
    throw new WorkspaceFileError("上传文件内容为空", 400);
  }
  if (params.data.byteLength > MAX_DIRECT_UPLOAD_BYTES) {
    throw new WorkspaceFileError("单次直传文件不能超过 25MB，请使用预签名上传", 413);
  }

  const storage = getStorage();
  await ensureTenantDirectories(storage, { workspaceId, userId });

  const id = `file-${randomUUID().slice(0, 10)}`;
  const storageKey = resolveWorkspaceUploadKey({
    workspaceId,
    fileId: id,
    filename,
  });

  await storage.writeFile(storageKey, params.data);
  await mirrorWriteToPodmanVolume(storageKey, params.data);

  const saved = await insertWorkspaceFileRecord({
    id,
    workspaceId,
    userId,
    kind: "upload",
    filename,
    mimeType: inferMimeType(filename, params.mimeType),
    size: params.data.byteLength,
    storageKey,
    sandboxPath: computeSandboxUploadPath(workspaceId, storageKey),
    driver: storage.driver,
    roomId: params.roomId ?? null,
    taskId: params.taskId ?? null,
    sessionId: params.sessionId ?? null,
  });

  await publishWorkbenchEvent({ type: "file_added", file: saved });
  return saved;
}

/**
 * Issues a presigned PUT upload plan against RustFS/S3 (or falls back to direct POST when on local-fs).
 */
export async function createPresignedWorkspaceUpload(params: {
  workspaceId: string;
  userId?: string;
  filename: string;
  mimeType?: string;
  size?: number;
}): Promise<PresignedUploadPlan> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const filename = params.filename.trim() || "file";

  if (!workspaceId) {
    throw new WorkspaceFileError("缺少 workspaceId", 400);
  }
  if (typeof params.size === "number" && params.size > MAX_PRESIGNED_UPLOAD_BYTES) {
    throw new WorkspaceFileError("单文件大小不能超过 200MB", 413);
  }

  const storage = getStorage();
  await ensureTenantDirectories(storage, { workspaceId, userId });

  const fileId = `file-${randomUUID().slice(0, 10)}`;
  const storageKey = resolveWorkspaceUploadKey({
    workspaceId,
    fileId,
    filename,
  });
  const sandboxPath = computeSandboxUploadPath(workspaceId, storageKey);
  const expiresInSeconds = 900;

  if (storage.getPresignedUploadUrl) {
    const uploadUrl = await storage.getPresignedUploadUrl(storageKey, {
      contentType: inferMimeType(filename, params.mimeType),
      expiresInSeconds,
    });
    return {
      mode: "presigned-put",
      fileId,
      storageKey,
      sandboxPath,
      uploadUrl,
      method: "PUT",
      headers: {
        "Content-Type": inferMimeType(filename, params.mimeType),
      },
      expiresInSeconds,
    };
  }

  return {
    mode: "direct",
    fileId,
    storageKey,
    sandboxPath,
    uploadUrl: "/api/files/upload",
    method: "POST",
    expiresInSeconds,
  };
}

/**
 * Finalizes a presigned PUT upload after the browser finished writing bytes to RustFS/S3:
 * validates object existence, mirrors to Podman host bind-mount if needed, saves PG metadata, and broadcasts.
 */
export async function completePresignedWorkspaceUpload(params: {
  workspaceId: string;
  userId?: string;
  fileId: string;
  storageKey: string;
  filename: string;
  mimeType?: string;
  roomId?: string;
  taskId?: string;
  sessionId?: string;
}): Promise<WorkspaceFileItem> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const fileId = params.fileId.trim();
  const filename = params.filename.trim() || "file";

  if (!workspaceId || !fileId || !params.storageKey?.trim()) {
    throw new WorkspaceFileError("缺少 workspaceId、fileId 或 storageKey", 400);
  }

  const normalizedKey = normalizeStorageKey(params.storageKey, false);
  const allowedPrefix = `${workspaceUploadsPrefix(workspaceId)}/`;
  if (!normalizedKey.startsWith(allowedPrefix)) {
    throw new WorkspaceFileError("非法存储路径：不属于当前工作区上传目录", 403);
  }

  const storage = getStorage();
  const stat = await storage.stat(normalizedKey);
  if (!stat || stat.kind !== "file") {
    throw new WorkspaceFileError("对象存储中未找到已上传的文件，请重试上传", 404);
  }

  if (shouldMirrorPodmanLocalFs() && stat.size <= MAX_PODMAN_MIRROR_BYTES) {
    const payload = await storage.readBuffer(normalizedKey);
    if (payload) {
      await mirrorWriteToPodmanVolume(normalizedKey, payload);
    }
  }

  const saved = await insertWorkspaceFileRecord({
    id: fileId,
    workspaceId,
    userId,
    kind: "upload",
    filename,
    mimeType: inferMimeType(filename, params.mimeType),
    size: stat.size,
    storageKey: normalizedKey,
    sandboxPath: computeSandboxUploadPath(workspaceId, normalizedKey),
    driver: storage.driver,
    roomId: params.roomId ?? null,
    taskId: params.taskId ?? null,
    sessionId: params.sessionId ?? null,
  });

  await publishWorkbenchEvent({ type: "file_added", file: saved });
  return saved;
}

/**
 * Registers an Agent-generated artifact into PostgreSQL `files` and ensures it is accessible
 * in `@kova/storage` (syncing from Podman local bind-mount into S3 when needed).
 */
export async function registerWorkspaceArtifact(params: {
  workspaceId: string;
  userId?: string;
  rawFilePath: string;
  content?: Buffer | string;
  roomId?: string;
  taskId?: string;
  sessionId?: string;
  runId?: string;
  sourceTool?: string;
}): Promise<WorkspaceFileItem | null> {
  const workspaceId = params.workspaceId.trim();
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const rawPath = params.rawFilePath.trim();
  if (!workspaceId || !rawPath) return null;

  let storageKey: string | null = null;
  let sandboxPath: string | null = null;

  if (rawPath.startsWith("/kova/workspace/artifacts/")) {
    const rel = normalizeStorageKey(rawPath.slice("/kova/workspace/artifacts/".length), false);
    storageKey = `${workspaceArtifactsPrefix(workspaceId)}/${rel}`;
    sandboxPath = `/kova/workspace/artifacts/${rel}`;
  } else if (rawPath.startsWith("/kova/workspace/files/")) {
    const rel = normalizeStorageKey(rawPath.slice("/kova/workspace/files/".length), false);
    storageKey = `${workspaceFilesPrefix(workspaceId)}/${rel}`;
    sandboxPath = `/kova/workspace/files/${rel}`;
  } else if (!rawPath.startsWith("/")) {
    // Relative path (e.g. `reports/summary.md` from `kova_write_volume_file(scope="artifacts")`)
    const rel = normalizeStorageKey(rawPath.replace(/^artifacts\//, ""), false);
    storageKey = `${workspaceArtifactsPrefix(workspaceId)}/${rel}`;
    sandboxPath = `/kova/workspace/artifacts/${rel}`;
  } else if (params.content !== undefined && params.runId) {
    const filename = path.basename(rawPath) || "artifact.txt";
    storageKey = resolveWorkspaceArtifactKey({
      workspaceId,
      runId: params.runId,
      filename,
    });
    const prefix = `${workspaceArtifactsPrefix(workspaceId)}/`;
    sandboxPath = `/kova/workspace/artifacts/${storageKey.slice(prefix.length)}`;
  } else {
    // Non-volume sandbox path without payload (e.g. `/work/src/foo.ts`): skip `files` table
    return null;
  }

  const storage = getStorage();
  const localFs = new LocalFsStorage(getKovaDataDir());
  let size = 0;

  if (params.content !== undefined) {
    const buf =
      typeof params.content === "string" ? Buffer.from(params.content, "utf8") : params.content;
    size = buf.byteLength;
    await storage.writeFile(storageKey, buf);
    await mirrorWriteToPodmanVolume(storageKey, buf);
  } else {
    const primaryStat = await storage.stat(storageKey);
    if (primaryStat && primaryStat.kind === "file") {
      size = primaryStat.size;
    } else if (shouldMirrorPodmanLocalFs()) {
      // Agent wrote inside Podman bind-mount: sync bytes up to S3 so web downloads work uniformly
      const localBuf = await localFs.readBuffer(storageKey);
      if (!localBuf) return null;
      size = localBuf.byteLength;
      await storage.writeFile(storageKey, localBuf);
    } else {
      return null;
    }
  }

  if (params.runId) {
    const existing = await findArtifactByRunAndPath(workspaceId, params.runId, sandboxPath);
    if (existing) {
      return existing;
    }
  }

  const filename = path.posix.basename(sandboxPath) || "artifact";
  const saved = await insertWorkspaceFileRecord({
    id: `file-${randomUUID().slice(0, 10)}`,
    workspaceId,
    userId,
    kind: "artifact",
    filename,
    mimeType: inferMimeType(filename),
    size,
    storageKey,
    sandboxPath,
    driver: storage.driver,
    roomId: params.roomId ?? null,
    taskId: params.taskId ?? null,
    sessionId: params.sessionId ?? null,
    runId: params.runId ?? null,
    sourceTool: params.sourceTool ?? null,
  });

  await publishWorkbenchEvent({ type: "file_added", file: saved });
  return saved;
}

/**
 * Reads file bytes for preview/download, falling back to Podman local bind-mount if needed.
 */
export async function readWorkspaceFileBinary(fileId: string): Promise<{
  file: WorkspaceFileItem;
  data: Buffer;
}> {
  const file = await getWorkspaceFileById(fileId);
  if (!file) {
    throw new WorkspaceFileError("文件不存在", 404);
  }

  const storage = getStorage();
  let data = await storage.readBuffer(file.storageKey);
  if (data === null && shouldMirrorPodmanLocalFs()) {
    const localFs = new LocalFsStorage(getKovaDataDir());
    data = await localFs.readBuffer(file.storageKey);
  }
  if (data === null) {
    throw new WorkspaceFileError("存储后端中未找到该文件内容", 404);
  }

  return { file, data };
}

/**
 * Returns a presigned download URL when backed by S3/RustFS, or the control-plane route URL otherwise.
 */
export async function resolveWorkspaceFileDownloadUrl(
  fileId: string,
  options?: { inline?: boolean; expiresInSeconds?: number }
): Promise<{
  file: WorkspaceFileItem;
  url: string;
  mode: "presigned-get" | "proxy";
  expiresInSeconds: number;
}> {
  const file = await getWorkspaceFileById(fileId);
  if (!file) {
    throw new WorkspaceFileError("文件不存在", 404);
  }

  const storage = getStorage();
  const expiresInSeconds = options?.expiresInSeconds ?? 900;
  if (storage.getPresignedDownloadUrl) {
    const existsInPrimary = await storage.exists(file.storageKey);
    if (existsInPrimary) {
      const url = await storage.getPresignedDownloadUrl(file.storageKey, {
        filename: file.filename,
        inline: options?.inline,
        expiresInSeconds,
      });
      return { file, url, mode: "presigned-get", expiresInSeconds };
    }
  }

  const suffix = options?.inline ? "" : "?download=1";
  return {
    file,
    url: `${file.downloadUrl}${suffix}`,
    mode: "proxy",
    expiresInSeconds,
  };
}

export async function deleteWorkspaceFile(fileId: string): Promise<WorkspaceFileItem> {
  const existing = await getWorkspaceFileById(fileId);
  if (!existing) {
    throw new WorkspaceFileError("文件不存在", 404);
  }

  const storage = getStorage();
  await storage.deleteFile(existing.storageKey).catch(() => {});
  await mirrorDeleteFromPodmanVolume(existing.storageKey);
  await deleteWorkspaceFileRecord(existing.id);

  await publishWorkbenchEvent({
    type: "file_deleted",
    workspaceId: existing.workspaceId,
    fileId: existing.id,
  });

  return existing;
}

/**
 * Resolves uploaded file IDs into `MessageAttachment[]` and links them to the message/room/task context.
 */
export async function resolveAndBindMessageAttachments(params: {
  workspaceId: string;
  fileIds?: string[];
  roomId?: string;
  taskId?: string;
  sessionId?: string;
  messageId?: string;
}): Promise<MessageAttachment[]> {
  if (!params.fileIds || params.fileIds.length === 0) return [];
  const files = await listWorkspaceFilesByIds(params.workspaceId, params.fileIds);
  if (files.length === 0) return [];

  await bindFilesToContext(
    params.workspaceId,
    files.map((f) => f.id),
    {
      roomId: params.roomId,
      taskId: params.taskId,
      sessionId: params.sessionId,
      messageId: params.messageId,
    }
  );

  return files.map(toMessageAttachment);
}

export async function listWorkspaceUploads(workspaceId: string): Promise<StorageEntryStat[]> {
  const storage = getStorage();
  return storage.listDir(workspaceUploadsPrefix(workspaceId));
}

export async function listWorkspaceFiles(
  workspaceId: string,
  options?: { kind?: WorkspaceFileKind | "all"; query?: string; taskId?: string; roomId?: string }
): Promise<WorkspaceFileItem[]> {
  return listWorkspaceFilesByWorkspace(workspaceId, options);
}
