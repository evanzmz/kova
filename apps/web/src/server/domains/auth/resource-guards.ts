import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  canDeleteTaskAsset,
  canEditTask,
  hasWorkspacePermission,
  type WorkspacePermission,
  type WorkspaceRole,
} from "@kova/protocol";
import { db } from "@/db";
import { rooms, tasks } from "@/db/schema";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { getRoomThreadRecord } from "@/server/domains/rooms/threads-repo";
import { getAgentRuntimeWithMachine } from "@/server/domains/runtimes/machines-repo";
import {
  getTaskAssetMeta,
  getTaskMeta,
  getTaskSessionOwnerInfo,
} from "@/server/domains/tasks/repo";
import type { Room, RoomThreadItem } from "@/types/workbench";
import {
  requireWorkspaceAccess,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
  type AuthContext,
} from "./guard";
import {
  AuthError,
  isUserRoomMember,
  requireRoomMember,
  requireRoomThreadOwner,
  requireTaskSessionOwner,
} from "./session";

function requireOptionalWorkspacePermission(
  ctx: AuthContext,
  workspaceId: string,
  permission?: WorkspacePermission,
  forbiddenMessage?: string
): WorkspaceRole {
  return permission
    ? requireWorkspacePermission(ctx, workspaceId, permission, forbiddenMessage)
    : requireWorkspaceAccess(ctx, workspaceId);
}

/**
 * Loads `roomId`, verifies workspace membership (plus optional permission),
 * and requires that `ctx.user.id` is a member of the room.
 */
export async function requireRoomAccess(
  ctx: AuthContext,
  roomId: string,
  options?: { permission?: WorkspacePermission; forbiddenMessage?: string }
): Promise<{ room: Room; role: WorkspaceRole }> {
  const room = await getRoomRecord(roomId);
  if (!room) {
    throw new AuthError("群聊不存在", 404);
  }
  const role = requireOptionalWorkspacePermission(
    ctx,
    room.workspaceId,
    options?.permission,
    options?.forbiddenMessage
  );
  requireRoomMember(room, ctx.user.id);
  return { room, role };
}

/**
 * Verifies workspace access, room membership, thread existence inside `roomId`,
 * and (by default) thread creator ownership.
 */
export async function requireRoomThreadAccess(
  ctx: AuthContext,
  roomId: string,
  threadId: string,
  options?: { permission?: WorkspacePermission; ownerOnly?: boolean; forbiddenMessage?: string }
): Promise<{ room: Room; thread: RoomThreadItem; role: WorkspaceRole }> {
  const { room, role } = await requireRoomAccess(ctx, roomId, options);
  const thread = await getRoomThreadRecord(threadId);
  if (!thread || thread.roomId !== roomId) {
    throw new AuthError("二级会话不存在", 404);
  }
  if (options?.ownerOnly !== false) {
    requireRoomThreadOwner(thread, ctx.user.id);
  }
  return { room, thread, role };
}

/**
 * Verifies task existence, workspace RBAC permission (or own/any resource permission),
 * and private-room membership if `task.roomId` still resolves to a workspace room.
 */
export async function requireTaskAccess(
  ctx: AuthContext,
  taskId: string,
  options?: {
    permission?: WorkspacePermission;
    requireEditable?: boolean;
    ownAnyPermission?: {
      ownPermission: WorkspacePermission;
      anyPermission: WorkspacePermission;
    };
    forbiddenMessage?: string;
  }
): Promise<{
  meta: {
    workspaceId: string;
    roomId: string;
    createdByUserId: string | null;
    assigneeUserId: string | null;
    assigneeName: string;
  };
  role: WorkspaceRole;
}> {
  const meta = await getTaskMeta(taskId);
  if (!meta) {
    throw new AuthError("任务不存在", 404);
  }

  const role = options?.ownAnyPermission
    ? requireWorkspaceResourcePermission(ctx, {
        workspaceId: meta.workspaceId,
        ownPermission: options.ownAnyPermission.ownPermission,
        anyPermission: options.ownAnyPermission.anyPermission,
        ownerUserId: meta.createdByUserId,
        forbiddenMessage: options.forbiddenMessage,
      })
    : requireOptionalWorkspacePermission(
        ctx,
        meta.workspaceId,
        options?.permission,
        options?.forbiddenMessage
      );

  if (meta.roomId) {
    const room = await getRoomRecord(meta.roomId);
    if (room && !isUserRoomMember(room, ctx.user.id)) {
      throw new AuthError("该任务属于私密群聊，你无权访问", 403);
    }
  }

  if (options?.requireEditable && !canEditTask(role, meta, ctx.user)) {
    throw new AuthError(
      options.forbiddenMessage ?? "仅任务创建人、负责人或工作区管理员可编辑此任务",
      403
    );
  }

  return { meta, role };
}

/**
 * Verifies task access and ensures the caller may delete `assetId`:
 * workspace Admin/Owner, task creator, or owner of the session that produced the asset.
 */
export async function requireTaskAssetDeleteAccess(
  ctx: AuthContext,
  taskId: string,
  assetId: string
): Promise<{ workspaceId: string; role: WorkspaceRole }> {
  const { meta, role } = await requireTaskAccess(ctx, taskId);
  const asset = await getTaskAssetMeta(taskId, assetId);
  if (!asset) {
    throw new AuthError("任务资产不存在", 404);
  }
  const allowed = canDeleteTaskAsset(
    role,
    {
      taskCreatedByUserId: meta.createdByUserId,
      assetSessionOwnerUserId: asset.sessionOwnerUserId,
    },
    ctx.user.id
  );
  if (!allowed) {
    throw new AuthError("仅任务创建人、该资产对应会话的发起人或工作区管理员可删除资产", 403);
  }
  return { workspaceId: meta.workspaceId, role };
}

/**
 * Verifies task session existence, workspace membership, task room membership,
 * and private task-session ownership.
 */
export async function requireTaskSessionAccess(
  ctx: AuthContext,
  sessionId: string
): Promise<{
  session: { workspaceId: string; taskId: string; createdByUserId: string | null };
  role: WorkspaceRole;
}> {
  const session = await getTaskSessionOwnerInfo(sessionId);
  if (!session) {
    throw new AuthError("任务会话不存在", 404);
  }
  const role = requireWorkspaceAccess(ctx, session.workspaceId);
  const taskMeta = await getTaskMeta(session.taskId);
  if (taskMeta?.roomId) {
    const room = await getRoomRecord(taskMeta.roomId);
    if (room && !isUserRoomMember(room, ctx.user.id)) {
      throw new AuthError("该任务属于私密群聊，你无权访问", 403);
    }
  }
  requireTaskSessionOwner(session, ctx.user.id);
  return { session, role };
}

/**
 * Checks whether a runtime machine is usable by `userId` within `workspaceId`.
 */
export function isMachineAccessibleToUser(
  machine: { workspaceId: string; visibility?: string | null; ownerUserId?: string | null },
  workspaceId: string,
  userId?: string | null
): boolean {
  if (machine.workspaceId !== workspaceId) {
    return false;
  }
  if (machine.visibility === "shared" || !machine.ownerUserId) {
    return true;
  }
  return Boolean(userId && machine.ownerUserId === userId);
}

/**
 * Ensures an optional `runtimeId` resolves to a runtime accessible by `ctx.user.id`
 * in `workspaceId`. Returns `null` when `runtimeId` is omitted/empty.
 */
export async function assertAccessibleRuntime(
  ctx: AuthContext,
  workspaceId: string,
  runtimeId?: string | null
) {
  const cleanId = runtimeId?.trim();
  if (!cleanId) return null;

  const rtWithMachine = await getAgentRuntimeWithMachine(cleanId);
  if (!rtWithMachine) {
    throw new AuthError("指定的节点运行时不存在", 404);
  }
  if (rtWithMachine.machine.workspaceId !== workspaceId) {
    throw new AuthError("目标运行时不属于当前工作区", 403);
  }
  if (!isMachineAccessibleToUser(rtWithMachine.machine, workspaceId, ctx.user.id)) {
    throw new AuthError("无权使用他人私有的执行节点", 403);
  }
  return rtWithMachine;
}

/**
 * Ensures none of `taskIds` in `workspaceId` belong to a private room hidden from `ctx.user.id`,
 * and (for non-admin members) only allows moving tasks that the caller can edit.
 */
export async function assertTasksReorderableByUser(
  ctx: AuthContext,
  workspaceId: string,
  orderedTaskIds: string[],
  movedTaskId?: string
): Promise<void> {
  if (orderedTaskIds.length === 0) return;
  const role = requireWorkspacePermission(ctx, workspaceId, "task:update");
  const rows = await db
    .select({
      id: tasks.id,
      roomId: tasks.roomId,
      createdByUserId: tasks.createdByUserId,
      assigneeUserId: tasks.assigneeUserId,
      assigneeName: tasks.assigneeName,
    })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.id, orderedTaskIds)))
    .orderBy(asc(tasks.sortOrder), desc(tasks.updatedAt));

  const roomIds = Array.from(new Set(rows.map((r) => r.roomId).filter(Boolean)));
  if (roomIds.length > 0) {
    const roomRows = await db
      .select({ id: rooms.id, members: rooms.members })
      .from(rooms)
      .where(and(eq(rooms.workspaceId, workspaceId), inArray(rooms.id, roomIds)));
    const roomMap = new Map(roomRows.map((r) => [r.id, r]));

    for (const row of rows) {
      if (!row.roomId) continue;
      const room = roomMap.get(row.roomId);
      if (room && !isUserRoomMember(room, ctx.user.id)) {
        throw new AuthError("包含属于私密群聊的任务，你无权访问或调整排序", 403);
      }
    }
  }

  if (hasWorkspacePermission(role, "task:update_any")) {
    return;
  }

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const currentOrder = rows.map((r) => r.id);
  const nextOrder = orderedTaskIds.filter((id) => rowById.has(id));

  const isSingleMove = (candidateId: string): boolean => {
    const a = currentOrder.filter((id) => id !== candidateId);
    const b = nextOrder.filter((id) => id !== candidateId);
    return a.length === b.length && a.every((id, i) => id === b[i]);
  };

  if (movedTaskId?.trim()) {
    const cleanMoved = movedTaskId.trim();
    const movedRow = rowById.get(cleanMoved);
    if (!movedRow || !canEditTask(role, movedRow, ctx.user) || !isSingleMove(cleanMoved)) {
      throw new AuthError("仅任务创建人、负责人或工作区管理员可调整该任务的排序", 403);
    }
    return;
  }

  const unchanged =
    currentOrder.length === nextOrder.length && currentOrder.every((id, i) => id === nextOrder[i]);
  if (unchanged) return;

  const singleEditableMoved = rows.some(
    (r) => canEditTask(role, r, ctx.user) && isSingleMove(r.id)
  );
  if (!singleEditableMoved) {
    throw new AuthError("仅任务创建人、负责人或工作区管理员可调整任务排序", 403);
  }
}

/**
 * Validates optional upload context (`roomId`, `taskId`, `sessionId`) against
 * `workspaceId` and verifies that `ctx.user.id` may write into each specified target.
 */
export async function assertFileUploadTargetAccessible(
  ctx: AuthContext,
  workspaceId: string,
  target: { roomId?: string; taskId?: string; sessionId?: string }
): Promise<void> {
  if (target.roomId) {
    const { room } = await requireRoomAccess(ctx, target.roomId, { permission: "file:upload" });
    if (room.workspaceId !== workspaceId) {
      throw new AuthError("群聊不存在", 404);
    }
  }

  if (target.taskId) {
    const { meta } = await requireTaskAccess(ctx, target.taskId);
    if (meta.workspaceId !== workspaceId) {
      throw new AuthError("任务不属于当前工作区", 403);
    }
    if (target.roomId && meta.roomId && meta.roomId !== target.roomId) {
      throw new AuthError("任务与指定群聊不匹配", 400);
    }
  }

  if (target.sessionId) {
    const { session } = await requireTaskSessionAccess(ctx, target.sessionId);
    if (session.workspaceId !== workspaceId) {
      throw new AuthError("任务会话不属于当前工作区", 403);
    }
    if (target.taskId && session.taskId !== target.taskId) {
      throw new AuthError("任务会话与指定任务不匹配", 400);
    }
  }
}
