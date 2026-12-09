import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentChatSessions, roomUserPreferences, taskSessions } from "@/db/schema";
import { getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import type { ExecutionSurface } from "@kova/protocol";
import {
  DEFAULT_LOCAL_USER_ID,
  ensureRoomStorageDirectories,
  getStorage,
  localManagedAgentChatDir,
  localManagedRoomDir,
  localManagedRoomThreadDir,
  localManagedSecretaryDir,
  localManagedTaskDir,
  sandboxAgentChatWorkDir,
  sandboxRoomWorkDir,
  sandboxSecretaryWorkDir,
  sandboxTaskWorkDir,
} from "@kova/storage";

const MANAGED_LOCAL_PREFIX = "~/.kova/workspaces/";

/**
 * Ensures the cloud shared directory structure (`rooms/{roomId}`, `uploads`, `artifacts`)
 * exists in tenant storage whenever a room is created or lazily accessed.
 */
export async function initRoomCloudDirectory(workspaceId: string, roomId: string): Promise<void> {
  try {
    await ensureRoomStorageDirectories(getStorage(), workspaceId, roomId);
  } catch (err) {
    console.warn(
      `[kova-dir] Failed to initialize cloud directory for room ${roomId}:`,
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function getRoomUserLocalWorkingDirectory(
  roomId: string,
  userId: string
): Promise<string | undefined> {
  const normalizedUserId = userId.trim() || DEFAULT_LOCAL_USER_ID;
  const [row] = await db
    .select({ localWorkingDirectory: roomUserPreferences.localWorkingDirectory })
    .from(roomUserPreferences)
    .where(
      and(eq(roomUserPreferences.roomId, roomId), eq(roomUserPreferences.userId, normalizedUserId))
    )
    .limit(1);
  return row?.localWorkingDirectory?.trim() || undefined;
}

export async function listRoomUserLocalWorkingDirectories(
  userId: string,
  roomIds: string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (roomIds.length === 0) return result;
  const normalizedUserId = userId.trim() || DEFAULT_LOCAL_USER_ID;
  const rows = await db
    .select({
      roomId: roomUserPreferences.roomId,
      localWorkingDirectory: roomUserPreferences.localWorkingDirectory,
    })
    .from(roomUserPreferences)
    .where(
      and(
        eq(roomUserPreferences.userId, normalizedUserId),
        inArray(roomUserPreferences.roomId, roomIds)
      )
    );
  for (const row of rows) {
    const clean = row.localWorkingDirectory?.trim();
    if (clean) {
      result.set(row.roomId, clean);
    }
  }
  return result;
}

/**
 * Normalizes a user-supplied custom host working directory path.
 * Treats empty strings or managed `~/.kova/workspaces/...` templates safely.
 */
export function sanitizeCustomWorkingDirectoryInput(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  // Reject control characters or null bytes
  if (/[\x00-\x1f]/.test(trimmed)) {
    throw new Error("工作目录路径包含非法控制字符");
  }
  return trimmed.replace(/[/\\]+$/, "") || "/";
}

function isManagedLocalPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, "/").trim();
  return normalized === "~/.kova/workspaces" || normalized.startsWith(MANAGED_LOCAL_PREFIX);
}

/**
 * Central Single Source of Truth resolving the effective working directory (`cwd`) for any run:
 *
 * Cloud Sandbox (`cloud_sandbox`):
 * - `room` / `room_thread` / `room_team_task`: `/kova/workspace/rooms/{roomId}` (shared room folder)
 * - `agent_chat`: `/kova/user/workspaces/{workspaceId}/agent-chats/{sessionId}`
 * - `task_session`: `/kova/workspace/tasks/{taskId}`
 * - `secretary`: `/kova/user/workspaces/{workspaceId}/secretary`
 *
 * Local Runtime (`local_bridge`):
 * - Checks machine ownership: only the machine's owner (or unowned dev machine) may override
 *   host directories outside `~/.kova/workspaces/...` (protects shared local machines).
 * - Resolution priority: explicit session/request `workingDirectory` > per-user room preference
 *   (from Room Settings) > workspace/scope-partitioned managed directory (`~/.kova/workspaces/...`).
 */
export async function resolveExecutionWorkingDirectory(params: {
  mode: "cloud_sandbox" | "local_bridge";
  workspaceId: string;
  userId: string;
  surface: ExecutionSurface;
  scopeId: string;
  roomId?: string;
  taskId?: string;
  explicitWorkingDirectory?: string | null;
  localMachine?: {
    ownerUserId?: string;
    visibility?: "private" | "shared";
  } | null;
}): Promise<string> {
  const userId = params.userId.trim() || DEFAULT_LOCAL_USER_ID;

  if (params.mode === "cloud_sandbox") {
    if (
      (params.surface === "room" ||
        params.surface === "room_thread" ||
        params.surface === "room_team_task") &&
      params.roomId
    ) {
      return sandboxRoomWorkDir(params.roomId);
    }
    if (params.surface === "agent_chat") {
      return sandboxAgentChatWorkDir(params.workspaceId, params.scopeId);
    }
    if (params.surface === "task_session" && params.taskId) {
      return sandboxTaskWorkDir(params.taskId);
    }
    if (params.surface === "secretary") {
      return sandboxSecretaryWorkDir(params.workspaceId);
    }
    return "/kova/workspace/files";
  }

  // Local bridge resolution
  const allowCustomHostPath =
    !params.localMachine?.ownerUserId || params.localMachine.ownerUserId === userId;

  const canUseHostPath = (candidate?: string | null): candidate is string => {
    const clean = candidate?.trim();
    if (!clean) return false;
    return allowCustomHostPath || isManagedLocalPath(clean);
  };

  if (canUseHostPath(params.explicitWorkingDirectory)) {
    return params.explicitWorkingDirectory.trim();
  }

  if (
    params.surface === "agent_chat" &&
    !params.scopeId.startsWith("runtime:") &&
    !params.scopeId.startsWith("custom:")
  ) {
    const [sessionRow] = await db
      .select({ workingDirectory: agentChatSessions.workingDirectory })
      .from(agentChatSessions)
      .where(eq(agentChatSessions.id, params.scopeId))
      .limit(1);
    if (canUseHostPath(sessionRow?.workingDirectory)) {
      return sessionRow!.workingDirectory!.trim();
    }
    return localManagedAgentChatDir(params.workspaceId, params.scopeId);
  }

  if (
    (params.surface === "room" ||
      params.surface === "room_thread" ||
      params.surface === "room_team_task") &&
    params.roomId
  ) {
    if (allowCustomHostPath) {
      const roomPref = await getRoomUserLocalWorkingDirectory(params.roomId, userId);
      if (roomPref) return roomPref;
    }
    if (params.surface === "room_thread") {
      return localManagedRoomThreadDir(params.workspaceId, params.roomId, params.scopeId);
    }
    return localManagedRoomDir(params.workspaceId, params.roomId);
  }

  if (params.surface === "task_session") {
    const [taskSessionRow] = await db
      .select({ workingDirectory: taskSessions.workingDirectory })
      .from(taskSessions)
      .where(eq(taskSessions.id, params.scopeId))
      .limit(1);
    if (canUseHostPath(taskSessionRow?.workingDirectory)) {
      return taskSessionRow!.workingDirectory!.trim();
    }
    if (params.taskId) {
      return localManagedTaskDir(params.workspaceId, params.taskId);
    }
  }

  if (params.surface === "secretary") {
    return localManagedSecretaryDir(params.workspaceId);
  }

  return localManagedAgentChatDir(params.workspaceId, params.scopeId);
}

/**
 * Convenience helper for domain services that need the resolved working directory before
 * compiling context prompts or persisting the initial session directory lock.
 */
export async function resolveTargetExecutionWorkingDirectory(params: {
  workspaceId: string;
  userId: string;
  surface: ExecutionSurface;
  scopeId: string;
  roomId?: string;
  taskId?: string;
  runtimeId?: string | null;
  explicitWorkingDirectory?: string | null;
}): Promise<{ mode: "cloud_sandbox" | "local_bridge"; workingDirectory: string }> {
  const loaded = params.runtimeId ? await getAgentRuntimeWithMachine(params.runtimeId) : null;
  const isLocal = Boolean(loaded && loaded.machine.kind === "local");
  const mode = isLocal ? "local_bridge" : "cloud_sandbox";
  const workingDirectory = await resolveExecutionWorkingDirectory({
    mode,
    workspaceId: params.workspaceId,
    userId: params.userId,
    surface: params.surface,
    scopeId: params.scopeId,
    roomId: params.roomId,
    taskId: params.taskId,
    explicitWorkingDirectory: params.explicitWorkingDirectory,
    localMachine: isLocal && loaded ? loaded.machine : null,
  });
  return { mode, workingDirectory };
}
