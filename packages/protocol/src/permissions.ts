import type { WorkspaceRole } from "./auth.js";

export type WorkspacePermission =
  | "workspace:update"
  | "workspace:delete"
  | "workspace:transfer"
  | "member:read"
  | "member:invite_member"
  | "member:invite_admin"
  | "member:revoke_invite"
  | "member:promote_admin"
  | "member:demote_admin"
  | "member:remove_member"
  | "member:remove_admin"
  | "provider:read_workspace_config"
  | "provider:manage_workspace"
  | "provider:manage_own"
  | "decision_model:manage"
  | "connector:manage"
  | "room:create"
  | "room:manage_own"
  | "room:manage_any"
  | "room:delete_any_message"
  | "task:create"
  | "task:update"
  | "task:update_any"
  | "task:delete_own"
  | "task:delete_any"
  | "file:read"
  | "file:upload"
  | "file:delete_own"
  | "file:delete_any"
  | "agent:create"
  | "agent:manage_own"
  | "agent:review_share"
  | "agent:manage_any"
  | "runtime:token_create"
  | "runtime:manage_own"
  | "runtime:manage_any"
  | "runtime:share_machine"
  | "sandbox:operate_own"
  | "sandbox:manage_any"
  | "sandbox:reap_all";

const MEMBER_PERMISSIONS: readonly WorkspacePermission[] = [
  "member:read",
  "provider:manage_own",
  "room:create",
  "room:manage_own",
  "task:create",
  "task:update",
  "task:delete_own",
  "file:read",
  "file:upload",
  "file:delete_own",
  "agent:create",
  "agent:manage_own",
  "runtime:token_create",
  "runtime:manage_own",
  "sandbox:operate_own",
];

const ADMIN_EXTRA_PERMISSIONS: readonly WorkspacePermission[] = [
  "workspace:update",
  "member:invite_member",
  "member:revoke_invite",
  "member:remove_member",
  "provider:read_workspace_config",
  "provider:manage_workspace",
  "decision_model:manage",
  "connector:manage",
  "room:manage_any",
  "room:delete_any_message",
  "task:update_any",
  "task:delete_any",
  "file:delete_any",
  "agent:review_share",
  "agent:manage_any",
  "runtime:manage_any",
  "runtime:share_machine",
  "sandbox:manage_any",
  "sandbox:reap_all",
];

const OWNER_EXTRA_PERMISSIONS: readonly WorkspacePermission[] = [
  "workspace:delete",
  "workspace:transfer",
  "member:invite_admin",
  "member:promote_admin",
  "member:demote_admin",
  "member:remove_admin",
];

export const WORKSPACE_ROLE_PERMISSIONS: Record<WorkspaceRole, ReadonlySet<WorkspacePermission>> = {
  member: new Set(MEMBER_PERMISSIONS),
  admin: new Set([...MEMBER_PERMISSIONS, ...ADMIN_EXTRA_PERMISSIONS]),
  owner: new Set([...MEMBER_PERMISSIONS, ...ADMIN_EXTRA_PERMISSIONS, ...OWNER_EXTRA_PERMISSIONS]),
};

export function getPermissionsForRole(role?: WorkspaceRole | null): WorkspacePermission[] {
  if (!role) return [];
  const set = WORKSPACE_ROLE_PERMISSIONS[role];
  return set ? Array.from(set) : [];
}

export function hasWorkspacePermission(
  role: WorkspaceRole | null | undefined,
  permission: WorkspacePermission
): boolean {
  if (!role) return false;
  return WORKSPACE_ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function isWorkspaceAdminRole(role?: WorkspaceRole | null): boolean {
  return role === "owner" || role === "admin";
}

export interface TaskPermissionActor {
  id: string;
  name?: string | null;
  handle?: string | null;
}

export interface TaskPermissionSubject {
  createdByUserId?: string | null;
  assigneeUserId?: string | null;
  assigneeName?: string | null;
}

/**
 * Checks whether `user` is the current assignee of `task`.
 * Prefers explicit `assigneeUserId`; falls back to case-insensitive `assigneeName` matching
 * `user.name` or `user.handle` for legacy tasks without `assigneeUserId`.
 */
export function isTaskAssignee(
  task: Pick<TaskPermissionSubject, "assigneeUserId" | "assigneeName">,
  user?: TaskPermissionActor | null
): boolean {
  if (!user?.id) return false;
  if (task.assigneeUserId) {
    return task.assigneeUserId === user.id;
  }
  const normalizedAssignee = task.assigneeName?.trim().toLowerCase();
  if (!normalizedAssignee) return false;
  const normalizedName = user.name?.trim().toLowerCase();
  const normalizedHandle = user.handle?.trim().toLowerCase();
  return Boolean(
    (normalizedName && normalizedAssignee === normalizedName) ||
    (normalizedHandle && normalizedAssignee === normalizedHandle)
  );
}

/**
 * Returns true if `user` with `role` can edit `task` fields/status:
 * workspace Admin/Owner (`task:update_any`), or task creator / task assignee with `task:update`.
 */
export function canEditTask(
  role: WorkspaceRole | null | undefined,
  task: TaskPermissionSubject,
  user?: TaskPermissionActor | null
): boolean {
  if (hasWorkspacePermission(role, "task:update_any")) return true;
  if (!user?.id || !hasWorkspacePermission(role, "task:update")) return false;
  const isCreator = Boolean(task.createdByUserId && task.createdByUserId === user.id);
  return isCreator || isTaskAssignee(task, user);
}

/**
 * Returns true if `userId` with `role` can delete `task`:
 * workspace Admin/Owner (`task:delete_any`), or task creator (`createdByUserId === userId`) with `task:delete_own`.
 */
export function canDeleteTask(
  role: WorkspaceRole | null | undefined,
  task: Pick<TaskPermissionSubject, "createdByUserId">,
  userId?: string | null
): boolean {
  if (hasWorkspacePermission(role, "task:delete_any")) return true;
  if (!userId || !hasWorkspacePermission(role, "task:delete_own")) return false;
  return Boolean(task.createdByUserId && task.createdByUserId === userId);
}

/**
 * Returns true if `userId` with `role` can delete a task asset:
 * workspace Admin/Owner (`task:delete_any`), task creator, or owner of the session that produced the asset.
 */
export function canDeleteTaskAsset(
  role: WorkspaceRole | null | undefined,
  params: {
    taskCreatedByUserId?: string | null;
    assetSessionOwnerUserId?: string | null;
  },
  userId?: string | null
): boolean {
  if (hasWorkspacePermission(role, "task:delete_any")) return true;
  if (!userId) return false;
  if (params.taskCreatedByUserId && params.taskCreatedByUserId === userId) return true;
  if (params.assetSessionOwnerUserId && params.assetSessionOwnerUserId === userId) return true;
  return false;
}
