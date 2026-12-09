import type { ExecutionSurface } from "@kova/protocol";
import { normalizeStorageKey } from "./drivers/local-fs";
import {
  StoragePathEscapeError,
  type StorageAdapter,
  type TenantFileScope,
  type TenantStorageContext,
} from "./types";

export const DEFAULT_LOCAL_USER_ID = "user-me";
export const SANDBOX_USER_VOLUME_DIR = "/kova/user";
export const SANDBOX_WORKSPACE_VOLUME_DIR = "/kova/workspace";

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]{1,128}$/;

export function sanitizeTenantSegment(raw: string, label: string): string {
  const value = raw.trim();
  if (!value || value === "." || value === ".." || !SAFE_SEGMENT_RE.test(value)) {
    throw new StoragePathEscapeError(`无效的 ${label} 标识`);
  }
  return value;
}

export function sanitizeFilename(rawName: string): string {
  const base = rawName
    .trim()
    .replace(/[\\/]+/g, "_")
    .replace(/[^\w.\-\u4e00-\u9fa5]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
  return base || "file";
}

export function userRootPrefix(userId: string): string {
  return `users/${sanitizeTenantSegment(userId, "userId")}`;
}

export function workspaceRootPrefix(workspaceId: string): string {
  return `workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}`;
}

export function userPiAgentPrefix(userId: string, workspaceId?: string): string {
  const base = `${userRootPrefix(userId)}/.pi-agent`;
  if (!workspaceId?.trim()) return base;
  return `${base}/${sanitizeTenantSegment(workspaceId, "workspaceId")}`;
}

export function userWorkspaceRootPrefix(userId: string, workspaceId: string): string {
  return `${userRootPrefix(userId)}/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}`;
}

export function userWorkspaceUploadsPrefix(userId: string, workspaceId: string): string {
  return `${userWorkspaceRootPrefix(userId, workspaceId)}/uploads`;
}

export function userWorkspaceArtifactsPrefix(userId: string, workspaceId: string): string {
  return `${userWorkspaceRootPrefix(userId, workspaceId)}/artifacts`;
}

export function userSessionsPrefix(userId: string): string {
  return `${userRootPrefix(userId)}/sessions`;
}

export function userFilesPrefix(userId: string): string {
  return `${userRootPrefix(userId)}/files`;
}

export function userAgentsPrefix(userId: string): string {
  return `${userRootPrefix(userId)}/agents`;
}

export function userSkillsPrefix(userId: string): string {
  return `${userRootPrefix(userId)}/skills`;
}

export function workspaceSessionsPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/sessions`;
}

export function workspaceFilesPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/files`;
}

export function workspaceUploadsPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/uploads`;
}

export function workspaceArtifactsPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/artifacts`;
}

export function workspaceAgentsPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/agents`;
}

export function workspaceSkillsPrefix(workspaceId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/skills`;
}

export function workspaceRoomRootPrefix(workspaceId: string, roomId: string): string {
  return `${workspaceRootPrefix(workspaceId)}/rooms/${sanitizeTenantSegment(roomId, "roomId")}`;
}

export function workspaceRoomUploadsPrefix(workspaceId: string, roomId: string): string {
  return `${workspaceRoomRootPrefix(workspaceId, roomId)}/uploads`;
}

export function workspaceRoomArtifactsPrefix(workspaceId: string, roomId: string): string {
  return `${workspaceRoomRootPrefix(workspaceId, roomId)}/artifacts`;
}

/**
 * Canonical Cloud Harness Sandbox working directories mounted inside persistent volumes
 * (`/kova/workspace` and `/kova/user`) so workspace/room files survive container restarts.
 */
export function sandboxRoomWorkDir(roomId: string): string {
  return `${SANDBOX_WORKSPACE_VOLUME_DIR}/rooms/${sanitizeTenantSegment(roomId, "roomId")}`;
}

export function sandboxAgentChatWorkDir(workspaceId: string, sessionId: string): string {
  return `${SANDBOX_USER_VOLUME_DIR}/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/agent-chats/${sanitizeTenantSegment(sessionId, "sessionId")}`;
}

export function sandboxTaskWorkDir(taskId: string): string {
  return `${SANDBOX_WORKSPACE_VOLUME_DIR}/tasks/${sanitizeTenantSegment(taskId, "taskId")}`;
}

export function sandboxSecretaryWorkDir(workspaceId: string): string {
  return `${SANDBOX_USER_VOLUME_DIR}/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/secretary`;
}

/**
 * Managed local runtime fallback directories (`~/.kova/workspaces/...`) partitioned by workspace
 * and conversation/room/task scope when the user does not bind a custom local repository path.
 */
export function localManagedAgentChatDir(workspaceId: string, sessionId: string): string {
  return `~/.kova/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/agent-chats/${sanitizeTenantSegment(sessionId, "sessionId")}`;
}

export function localManagedRoomDir(workspaceId: string, roomId: string): string {
  return `~/.kova/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/rooms/${sanitizeTenantSegment(roomId, "roomId")}`;
}

export function localManagedRoomThreadDir(
  workspaceId: string,
  roomId: string,
  threadId: string
): string {
  return `${localManagedRoomDir(workspaceId, roomId)}/threads/${sanitizeTenantSegment(threadId, "threadId")}`;
}

export function localManagedTaskDir(workspaceId: string, taskId: string): string {
  return `~/.kova/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/tasks/${sanitizeTenantSegment(taskId, "taskId")}`;
}

export function localManagedSecretaryDir(workspaceId: string): string {
  return `~/.kova/workspaces/${sanitizeTenantSegment(workspaceId, "workspaceId")}/secretary`;
}

/**
 * Resolves a tenant-jailed storage key inside either:
 * - `users/{userId}/files/...` (personal private files)
 * - `workspaces/{workspaceId}/files/...` (shared workspace files)
 */
export function resolveTenantFileKey(
  tenant: TenantStorageContext,
  scope: TenantFileScope,
  relativePath = "",
  allowEmpty = false
): string {
  const basePrefix =
    scope === "personal"
      ? userFilesPrefix(tenant.userId)
      : workspaceFilesPrefix(tenant.workspaceId);
  const cleanRel = normalizeStorageKey(relativePath, allowEmpty);
  const fullKey = cleanRel ? `${basePrefix}/${cleanRel}` : basePrefix;

  if (fullKey !== basePrefix && !fullKey.startsWith(`${basePrefix}/`)) {
    throw new StoragePathEscapeError("文件路径越出当前租户目录");
  }
  return fullKey;
}

/**
 * Resolves the canonical key for a user-uploaded file in a workspace:
 * `workspaces/{workspaceId}/uploads/{yyyy}/{mm}/{fileId}_{sanitizedFilename}`
 */
export function resolveWorkspaceUploadKey(params: {
  workspaceId: string;
  fileId: string;
  filename: string;
  date?: Date;
}): string {
  const now = params.date ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const safeId = sanitizeTenantSegment(params.fileId, "fileId");
  const safeName = sanitizeFilename(params.filename);
  return `${workspaceUploadsPrefix(params.workspaceId)}/${yyyy}/${mm}/${safeId}_${safeName}`;
}

/**
 * Resolves the canonical key for a strictly personal upload (secretary, 1:1 agent chat,
 * private task session, private room thread):
 * `users/{userId}/workspaces/{workspaceId}/uploads/{yyyy}/{mm}/{fileId}_{sanitizedFilename}`
 */
export function resolvePersonalUploadKey(params: {
  userId: string;
  workspaceId: string;
  fileId: string;
  filename: string;
  date?: Date;
}): string {
  const now = params.date ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const safeId = sanitizeTenantSegment(params.fileId, "fileId");
  const safeName = sanitizeFilename(params.filename);
  return `${userWorkspaceUploadsPrefix(params.userId, params.workspaceId)}/${yyyy}/${mm}/${safeId}_${safeName}`;
}

/**
 * Resolves the canonical key for a private room upload:
 * `workspaces/{workspaceId}/rooms/{roomId}/uploads/{yyyy}/{mm}/{fileId}_{sanitizedFilename}`
 */
export function resolveRoomUploadKey(params: {
  workspaceId: string;
  roomId: string;
  fileId: string;
  filename: string;
  date?: Date;
}): string {
  const now = params.date ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const safeId = sanitizeTenantSegment(params.fileId, "fileId");
  const safeName = sanitizeFilename(params.filename);
  return `${workspaceRoomUploadsPrefix(params.workspaceId, params.roomId)}/${yyyy}/${mm}/${safeId}_${safeName}`;
}

/**
 * Resolves the canonical key for an Agent-produced artifact:
 * `workspaces/{workspaceId}/artifacts/{runId}/{sanitizedFilename}`
 */
export function resolveWorkspaceArtifactKey(params: {
  workspaceId: string;
  runId: string;
  filename: string;
}): string {
  const safeRun = sanitizeTenantSegment(params.runId, "runId");
  const safeName = sanitizeFilename(params.filename);
  return `${workspaceArtifactsPrefix(params.workspaceId)}/${safeRun}/${safeName}`;
}

/**
 * Resolves the canonical key for a strictly personal Agent-produced artifact:
 * `users/{userId}/workspaces/{workspaceId}/artifacts/{runId}/{sanitizedFilename}`
 */
export function resolvePersonalArtifactKey(params: {
  userId: string;
  workspaceId: string;
  runId: string;
  filename: string;
}): string {
  const safeRun = sanitizeTenantSegment(params.runId, "runId");
  const safeName = sanitizeFilename(params.filename);
  return `${userWorkspaceArtifactsPrefix(params.userId, params.workspaceId)}/${safeRun}/${safeName}`;
}

/**
 * Resolves the canonical key for a private-room Agent-produced artifact:
 * `workspaces/{workspaceId}/rooms/{roomId}/artifacts/{runId}/{sanitizedFilename}`
 */
export function resolveRoomArtifactKey(params: {
  workspaceId: string;
  roomId: string;
  runId: string;
  filename: string;
}): string {
  const safeRun = sanitizeTenantSegment(params.runId, "runId");
  const safeName = sanitizeFilename(params.filename);
  return `${workspaceRoomArtifactsPrefix(params.workspaceId, params.roomId)}/${safeRun}/${safeName}`;
}

export function resolveSessionStorageKey(params: {
  surface: ExecutionSurface;
  tenant: TenantStorageContext;
  scopeId: string;
}): string {
  const safeWs = sanitizeTenantSegment(params.tenant.workspaceId, "workspaceId");
  const safeScope = sanitizeTenantSegment(params.scopeId, "scopeId");

  if (params.surface === "secretary") {
    return `${userSessionsPrefix(params.tenant.userId)}/secretary--${safeWs}.jsonl`;
  }
  if (params.surface === "agent_chat") {
    return `${userSessionsPrefix(params.tenant.userId)}/agent-chat--${safeWs}--${safeScope}.jsonl`;
  }
  if (params.surface === "room") {
    return `${workspaceSessionsPrefix(safeWs)}/room--${safeScope}.jsonl`;
  }
  if (params.surface === "room_thread") {
    return `${userSessionsPrefix(params.tenant.userId)}/room-thread--${safeWs}--${safeScope}.jsonl`;
  }
  if (params.surface === "room_team_task") {
    return `${userSessionsPrefix(params.tenant.userId)}/room-team-task--${safeWs}--${safeScope}.jsonl`;
  }
  return `${userSessionsPrefix(params.tenant.userId)}/task-session--${safeWs}--${safeScope}.jsonl`;
}

const initializedTenantKeys = new Set<string>();

export async function ensureTenantDirectories(
  storage: StorageAdapter,
  tenant: TenantStorageContext
): Promise<void> {
  const cacheKey = `${storage.driver}:${tenant.userId}:${tenant.workspaceId}`;
  if (initializedTenantKeys.has(cacheKey)) {
    return;
  }

  await Promise.all([
    storage.ensureDir(userPiAgentPrefix(tenant.userId)),
    storage.ensureDir(userPiAgentPrefix(tenant.userId, tenant.workspaceId)),
    storage.ensureDir(userWorkspaceUploadsPrefix(tenant.userId, tenant.workspaceId)),
    storage.ensureDir(userWorkspaceArtifactsPrefix(tenant.userId, tenant.workspaceId)),
    storage.ensureDir(userSessionsPrefix(tenant.userId)),
    storage.ensureDir(userFilesPrefix(tenant.userId)),
    storage.ensureDir(userAgentsPrefix(tenant.userId)),
    storage.ensureDir(userSkillsPrefix(tenant.userId)),
    storage.ensureDir(workspaceSessionsPrefix(tenant.workspaceId)),
    storage.ensureDir(workspaceFilesPrefix(tenant.workspaceId)),
    storage.ensureDir(workspaceUploadsPrefix(tenant.workspaceId)),
    storage.ensureDir(workspaceArtifactsPrefix(tenant.workspaceId)),
    storage.ensureDir(workspaceAgentsPrefix(tenant.workspaceId)),
    storage.ensureDir(workspaceSkillsPrefix(tenant.workspaceId)),
  ]);

  initializedTenantKeys.add(cacheKey);
}

/**
 * Initializes the shared cloud storage directories (`rooms/{roomId}`, `uploads`, `artifacts`)
 * whenever a workspace group chat room is created.
 */
export async function ensureRoomStorageDirectories(
  storage: StorageAdapter,
  workspaceId: string,
  roomId: string
): Promise<void> {
  await Promise.all([
    storage.ensureDir(workspaceRoomRootPrefix(workspaceId, roomId)),
    storage.ensureDir(workspaceRoomUploadsPrefix(workspaceId, roomId)),
    storage.ensureDir(workspaceRoomArtifactsPrefix(workspaceId, roomId)),
  ]);
}
