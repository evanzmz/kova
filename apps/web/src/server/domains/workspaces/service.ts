import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { rooms, workspaceMembers, workspaces } from "@/db/schema";
import {
  invalidateUserAuthCache,
  invalidateWorkspaceAuthCache,
} from "@/server/domains/auth/authz-cache";
import { AuthError } from "@/server/domains/auth/session";
import { revokeWorkspaceUserRuntimeTokens } from "@/server/domains/runtimes";
import {
  stopAllWorkspaceCloudSandboxes,
  stopTenantCloudSandbox,
} from "@/server/domains/sandboxes/service";
import { formatWorkspaceRoleLabel } from "@/server/domains/workspaces/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  BUILTIN_CONNECTOR_PRESETS,
  getDefaultConnectorIdsForSurface,
  getDefaultWorkspaceConnectorIds,
  TEAM_CAPTAIN_CONNECTOR_ID,
  type ExecutionSurface,
  type WorkspaceRole,
} from "@kova/protocol";
import type { Room, Workspace } from "@/types/workbench";

const VALID_CONNECTOR_IDS = new Set(BUILTIN_CONNECTOR_PRESETS.map((c) => c.id));

function mapWorkspaceRow(row: typeof workspaces.$inferSelect): Workspace {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    description: row.description ?? undefined,
    enabledConnectorIds: Array.isArray(row.enabledConnectorIds)
      ? row.enabledConnectorIds
      : undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function updateWorkspaceSettings(
  workspaceId: string,
  patch: {
    name?: string;
    description?: string | null;
    keyPrefix?: string;
  }
): Promise<Workspace> {
  const [existing] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!existing) {
    throw new AuthError("工作区不存在", 404);
  }

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (!nextName) {
    throw new AuthError("工作区名称不能为空", 400);
  }

  let nextPrefix = existing.keyPrefix;
  if (patch.keyPrefix !== undefined) {
    const cleaned = patch.keyPrefix
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 4)
      .toUpperCase();
    if (cleaned.length < 2) {
      throw new AuthError("工作区编号前缀需为 2~4 位字母或数字", 400);
    }
    nextPrefix = cleaned;
  }

  const nextDescription =
    patch.description === null
      ? null
      : patch.description !== undefined
        ? patch.description.trim() || null
        : existing.description;

  const [updated] = await db
    .update(workspaces)
    .set({
      name: nextName,
      keyPrefix: nextPrefix,
      description: nextDescription,
    })
    .where(eq(workspaces.id, workspaceId))
    .returning();

  const mapped = mapWorkspaceRow(updated);
  await publishWorkbenchEvent({ type: "workspace_updated", workspace: mapped });
  return mapped;
}

export async function deleteWorkspaceRecord(workspaceId: string): Promise<void> {
  const memberRows = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId));

  // Tear down all running Cloud Harness sandboxes & revoke their runtime tokens before cascade-deleting rows
  await stopAllWorkspaceCloudSandboxes(workspaceId).catch((err) => {
    console.warn(
      "[kova-workspace] Failed to tear down cloud sandboxes before deleting workspace:",
      err instanceof Error ? err.message : String(err)
    );
  });

  const [deleted] = await db
    .delete(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .returning({ id: workspaces.id });

  if (!deleted) {
    throw new AuthError("工作区不存在", 404);
  }

  await Promise.all(memberRows.map((row) => invalidateUserAuthCache(row.userId)));
  await publishWorkbenchEvent({ type: "workspace_deleted", workspaceId });
}

async function syncMemberRoleLabelInRooms(
  workspaceId: string,
  userId: string,
  nextRole: WorkspaceRole
): Promise<void> {
  const wsRooms = await db.select().from(rooms).where(eq(rooms.workspaceId, workspaceId));
  const now = new Date();
  const nextRoleLabel = formatWorkspaceRoleLabel(nextRole);

  for (const roomRow of wsRooms) {
    const current = Array.isArray(roomRow.members) ? roomRow.members : [];
    let changed = false;
    const nextMembers = current.map((m) => {
      if (m.kind === "human" && m.id === userId && m.role !== nextRoleLabel) {
        changed = true;
        return { ...m, role: nextRoleLabel };
      }
      return m;
    });
    if (!changed) continue;

    await db
      .update(rooms)
      .set({ members: nextMembers, updatedAt: now })
      .where(eq(rooms.id, roomRow.id));

    const updatedRoom: Room = {
      id: roomRow.id,
      workspaceId: roomRow.workspaceId,
      createdByUserId: roomRow.createdByUserId ?? undefined,
      isDefault: roomRow.isDefault,
      name: roomRow.name,
      description: roomRow.description ?? undefined,
      announcement: roomRow.announcement ?? undefined,
      aiReplyMode: roomRow.aiReplyMode === "auto" ? "auto" : "mention",
      members: nextMembers,
      createdAt: roomRow.createdAt.toISOString(),
      updatedAt: now.toISOString(),
    };
    await publishWorkbenchEvent({ type: "room_updated", room: updatedRoom });
  }
}

export async function updateWorkspaceMemberRole(params: {
  workspaceId: string;
  actorRole: WorkspaceRole;
  targetUserId: string;
  nextRole: "admin" | "member";
}): Promise<void> {
  if (params.actorRole !== "owner") {
    throw new AuthError("仅工作区所有者可调整成员管理员角色", 403);
  }

  const [targetMembership] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, params.workspaceId),
        eq(workspaceMembers.userId, params.targetUserId)
      )
    )
    .limit(1);

  if (!targetMembership) {
    throw new AuthError("目标成员不在该工作区中", 404);
  }
  if (targetMembership.role === "owner") {
    throw new AuthError("无法直接修改工作区所有者的角色，请先转让所有权", 400);
  }
  if (targetMembership.role === params.nextRole) {
    return;
  }

  await db
    .update(workspaceMembers)
    .set({ role: params.nextRole })
    .where(eq(workspaceMembers.id, targetMembership.id));

  await Promise.all([
    invalidateUserAuthCache(params.targetUserId),
    syncMemberRoleLabelInRooms(params.workspaceId, params.targetUserId, params.nextRole),
  ]);

  await publishWorkbenchEvent({
    type: "workspace_members_changed",
    workspaceId: params.workspaceId,
  });
}

export async function transferWorkspaceOwnership(params: {
  workspaceId: string;
  currentOwnerId: string;
  targetUserId: string;
}): Promise<void> {
  if (params.currentOwnerId === params.targetUserId) {
    throw new AuthError("不能转让给自己", 400);
  }

  const [targetMembership] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, params.workspaceId),
        eq(workspaceMembers.userId, params.targetUserId)
      )
    )
    .limit(1);

  if (!targetMembership) {
    throw new AuthError("目标用户不是该工作区成员", 404);
  }

  await db.transaction(async (tx) => {
    await tx
      .update(workspaceMembers)
      .set({ role: "admin" })
      .where(
        and(
          eq(workspaceMembers.workspaceId, params.workspaceId),
          eq(workspaceMembers.userId, params.currentOwnerId)
        )
      );

    await tx
      .update(workspaceMembers)
      .set({ role: "owner" })
      .where(eq(workspaceMembers.id, targetMembership.id));
  });

  await Promise.all([
    invalidateWorkspaceAuthCache(params.workspaceId),
    syncMemberRoleLabelInRooms(params.workspaceId, params.currentOwnerId, "admin"),
    syncMemberRoleLabelInRooms(params.workspaceId, params.targetUserId, "owner"),
  ]);

  await publishWorkbenchEvent({
    type: "workspace_members_changed",
    workspaceId: params.workspaceId,
  });
}

export async function removeWorkspaceMember(params: {
  workspaceId: string;
  actorUserId: string;
  actorRole: WorkspaceRole;
  targetUserId: string;
}): Promise<void> {
  const [targetMembership] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, params.workspaceId),
        eq(workspaceMembers.userId, params.targetUserId)
      )
    )
    .limit(1);

  if (!targetMembership) {
    throw new AuthError("该成员不在工作区中", 404);
  }

  const isSelf = params.actorUserId === params.targetUserId;
  if (!isSelf) {
    if (
      (targetMembership.role === "owner" || targetMembership.role === "admin") &&
      params.actorRole !== "owner"
    ) {
      throw new AuthError("仅工作区所有者可移除管理员", 403);
    }
    if (params.actorRole !== "owner" && params.actorRole !== "admin") {
      throw new AuthError("仅管理员或所有者可移除工作区成员", 403);
    }
  }

  if (targetMembership.role === "owner") {
    throw new AuthError(
      isSelf ? "工作区所有者不能直接退出，请先转让所有权或解散工作区" : "无法移除工作区所有者",
      400
    );
  }

  await db.delete(workspaceMembers).where(eq(workspaceMembers.id, targetMembership.id));

  // Strip removed user from all rooms in this workspace
  const wsRooms = await db.select().from(rooms).where(eq(rooms.workspaceId, params.workspaceId));
  const now = new Date();
  for (const roomRow of wsRooms) {
    const current = Array.isArray(roomRow.members) ? roomRow.members : [];
    const filtered = current.filter((m) => !(m.kind === "human" && m.id === params.targetUserId));
    if (filtered.length === current.length) continue;

    await db
      .update(rooms)
      .set({ members: filtered, updatedAt: now })
      .where(eq(rooms.id, roomRow.id));

    const updatedRoom: Room = {
      id: roomRow.id,
      workspaceId: roomRow.workspaceId,
      createdByUserId: roomRow.createdByUserId ?? undefined,
      isDefault: roomRow.isDefault,
      name: roomRow.name,
      description: roomRow.description ?? undefined,
      announcement: roomRow.announcement ?? undefined,
      aiReplyMode: roomRow.aiReplyMode === "auto" ? "auto" : "mention",
      members: filtered,
      createdAt: roomRow.createdAt.toISOString(),
      updatedAt: now.toISOString(),
    };
    await publishWorkbenchEvent({ type: "room_updated", room: updatedRoom });
  }

  // Tear down removed member's Cloud Harness sandboxes and revoke their runtime tokens in this workspace
  await Promise.all([
    stopTenantCloudSandbox(params.workspaceId, params.targetUserId, { removeRecord: true }).catch(
      (err) => {
        console.warn(
          "[kova-workspace] Failed to stop removed member cloud sandbox:",
          err instanceof Error ? err.message : String(err)
        );
      }
    ),
    revokeWorkspaceUserRuntimeTokens(params.workspaceId, params.targetUserId).catch((err) => {
      console.warn(
        "[kova-workspace] Failed to revoke removed member runtime tokens:",
        err instanceof Error ? err.message : String(err)
      );
    }),
  ]);

  await invalidateUserAuthCache(params.targetUserId);
  await publishWorkbenchEvent({
    type: "workspace_member_removed",
    workspaceId: params.workspaceId,
    userId: params.targetUserId,
  });
  await publishWorkbenchEvent({
    type: "workspace_members_changed",
    workspaceId: params.workspaceId,
  });
}

export async function updateWorkspaceConnectors(
  workspaceId: string,
  enabledConnectorIds: string[]
): Promise<string[]> {
  const sanitized = Array.from(
    new Set(enabledConnectorIds.map((id) => id.trim()).filter((id) => VALID_CONNECTOR_IDS.has(id)))
  );

  const [updated] = await db
    .update(workspaces)
    .set({ enabledConnectorIds: sanitized })
    .where(eq(workspaces.id, workspaceId))
    .returning({ id: workspaces.id });

  if (!updated) {
    throw new AuthError("工作区不存在", 404);
  }

  await publishWorkbenchEvent({
    type: "connectors_changed",
    workspaceId,
    enabledConnectorIds: sanitized,
  });

  return sanitized;
}

export async function getWorkspaceEnabledConnectorIds(workspaceId: string): Promise<string[]> {
  const [ws] = await db
    .select({ enabledConnectorIds: workspaces.enabledConnectorIds })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (ws && Array.isArray(ws.enabledConnectorIds)) {
    return ws.enabledConnectorIds.filter((id) => VALID_CONNECTOR_IDS.has(id));
  }
  return getDefaultWorkspaceConnectorIds();
}

export async function filterEffectiveConnectorIdsForWorkspace(params: {
  workspaceId: string;
  surface: ExecutionSurface;
  requestedIds?: string[] | null;
}): Promise<string[]> {
  const allowedSet = new Set(await getWorkspaceEnabledConnectorIds(params.workspaceId));
  const candidate = params.requestedIds ?? getDefaultConnectorIdsForSurface(params.surface);
  return Array.from(
    new Set(
      candidate.filter((id) => {
        if (params.surface === "room_thread" && id === TEAM_CAPTAIN_CONNECTOR_ID) {
          return true;
        }
        return allowedSet.has(id);
      })
    )
  );
}
