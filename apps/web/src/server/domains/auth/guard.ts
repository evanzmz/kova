import {
  hasWorkspacePermission,
  type AuthUser,
  type WorkspacePermission,
  type WorkspaceRole,
} from "@kova/protocol";
import { AuthError, resolveAuthSessionContext } from "./session";

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
  rolesByWorkspace: Record<string, WorkspaceRole>;
}

/**
 * Requires an authenticated user via JWT / Refresh session and returns their
 * RBAC context (`user`, `sessionId`, `rolesByWorkspace`).
 */
export async function requireAuthContext(request?: Request): Promise<AuthContext> {
  const ctx = await resolveAuthSessionContext(request);
  if (!ctx) {
    throw new AuthError("请先登录后再访问工作台", 401);
  }
  return {
    user: ctx.user,
    sessionId: ctx.sessionId,
    rolesByWorkspace: ctx.rolesByWorkspace,
  };
}

/**
 * Requires membership in `workspaceId` and returns the user's `WorkspaceRole`.
 */
export function requireWorkspaceAccess(ctx: AuthContext, workspaceId: string): WorkspaceRole {
  const role = ctx.rolesByWorkspace[workspaceId];
  if (!role) {
    throw new AuthError("你不是该工作区的成员，无权访问", 403);
  }
  return role;
}

/**
 * Requires `permission` in `workspaceId` under the RBAC matrix.
 */
export function requireWorkspacePermission(
  ctx: AuthContext,
  workspaceId: string,
  permission: WorkspacePermission,
  forbiddenMessage?: string
): WorkspaceRole {
  const role = requireWorkspaceAccess(ctx, workspaceId);
  if (!hasWorkspacePermission(role, permission)) {
    throw new AuthError(forbiddenMessage ?? "当前工作区角色无权执行此操作", 403);
  }
  return role;
}

/**
 * Composite RBAC + ABAC resource ownership guard:
 * - Passes if the user's role grants `anyPermission`, OR
 * - Passes if `ownerUserId === ctx.user.id` AND the user's role grants `ownPermission`.
 */
export function requireWorkspaceResourcePermission(
  ctx: AuthContext,
  options: {
    workspaceId: string;
    ownPermission: WorkspacePermission;
    anyPermission: WorkspacePermission;
    ownerUserId?: string | null;
    forbiddenMessage?: string;
  }
): WorkspaceRole {
  const role = requireWorkspaceAccess(ctx, options.workspaceId);
  if (hasWorkspacePermission(role, options.anyPermission)) {
    return role;
  }
  const isOwner = Boolean(options.ownerUserId && options.ownerUserId === ctx.user.id);
  if (isOwner && hasWorkspacePermission(role, options.ownPermission)) {
    return role;
  }
  throw new AuthError(options.forbiddenMessage ?? "仅资源创建人或工作区管理员可执行此操作", 403);
}

export {
  assertAccessibleRuntime,
  assertFileUploadTargetAccessible,
  assertTasksReorderableByUser,
  isMachineAccessibleToUser,
  requireRoomAccess,
  requireRoomThreadAccess,
  requireTaskAccess,
  requireTaskAssetDeleteAccess,
  requireTaskSessionAccess,
} from "./resource-guards";
