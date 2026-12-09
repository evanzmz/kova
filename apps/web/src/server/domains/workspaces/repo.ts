import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agents, roomMessages, rooms, users, workspaceMembers, workspaces } from "@/db/schema";
import { initRoomCloudDirectory } from "@/server/agent/working-directory";
import { invalidateUserAuthCache } from "@/server/domains/auth/authz-cache";
import type { AuthUser, WorkspaceMemberItem, WorkspaceRole } from "@kova/protocol";
import type { ChatMessageItem, Room, RoomMember, Workspace } from "@/types/workbench";

export const DEFAULT_KOVA_AGENT_MEMBER: RoomMember = {
  id: "member-agent-kova",
  handle: "kova",
  name: "Kova",
  kind: "agent",
  role: "Kova 智能助手",
  avatarText: "Kv",
  avatarTone: "violet",
  agentSource: "default",
};

/** @deprecated Prefer `DEFAULT_KOVA_AGENT_MEMBER` */
export const DEFAULT_PI_AGENT_MEMBER: RoomMember = DEFAULT_KOVA_AGENT_MEMBER;

function toAvatarTone(raw: string): RoomMember["avatarTone"] {
  if (raw === "blue" || raw === "violet" || raw === "emerald" || raw === "amber") {
    return raw;
  }
  return "neutral";
}

export function formatWorkspaceRoleLabel(role: string): string {
  return role === "owner" ? "Owner" : role === "admin" ? "Admin" : "Member";
}

export function authUserToRoomMember(user: AuthUser, role: WorkspaceRole = "member"): RoomMember {
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    kind: "human",
    role: formatWorkspaceRoleLabel(role),
    avatarText: user.avatarText,
    avatarTone: user.avatarTone,
    avatar: user.avatar ?? null,
  };
}

/**
 * Loads specific human members of a workspace (strictly filtered by `workspaceMembers`)
 * as `RoomMember[]`. Used when creating a room with invited initial members or adding a member.
 */
export async function listWorkspaceHumanRoomMembersByUserIds(
  workspaceId: string,
  userIds: string[]
): Promise<RoomMember[]> {
  const uniqueIds = Array.from(new Set(userIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const rows = await db
    .select({
      userId: users.id,
      handle: users.handle,
      name: users.name,
      avatarText: users.avatarText,
      avatarTone: users.avatarTone,
      avatar: users.avatar,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(users.id, uniqueIds)))
    .orderBy(asc(workspaceMembers.createdAt));

  return rows.map((r) => ({
    id: r.userId,
    handle: r.handle,
    name: r.name,
    kind: "human",
    role: formatWorkspaceRoleLabel(r.role),
    avatarText: r.avatarText,
    avatarTone: toAvatarTone(r.avatarTone),
    avatar: r.avatar ?? null,
  }));
}

export async function listWorkspaceMembersGrouped(
  workspaceIds?: string[]
): Promise<Record<string, WorkspaceMemberItem[]>> {
  if (workspaceIds && workspaceIds.length === 0) return {};

  const rows = workspaceIds
    ? await db
        .select({
          membershipId: workspaceMembers.id,
          workspaceId: workspaceMembers.workspaceId,
          userId: workspaceMembers.userId,
          role: workspaceMembers.role,
          joinedAt: workspaceMembers.createdAt,
          handle: users.handle,
          name: users.name,
          email: users.email,
          avatarText: users.avatarText,
          avatarTone: users.avatarTone,
          avatar: users.avatar,
        })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(inArray(workspaceMembers.workspaceId, workspaceIds))
        .orderBy(asc(workspaceMembers.createdAt))
    : await db
        .select({
          membershipId: workspaceMembers.id,
          workspaceId: workspaceMembers.workspaceId,
          userId: workspaceMembers.userId,
          role: workspaceMembers.role,
          joinedAt: workspaceMembers.createdAt,
          handle: users.handle,
          name: users.name,
          email: users.email,
          avatarText: users.avatarText,
          avatarTone: users.avatarTone,
          avatar: users.avatar,
        })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .orderBy(asc(workspaceMembers.createdAt));

  const grouped: Record<string, WorkspaceMemberItem[]> = {};
  for (const r of rows) {
    const list = grouped[r.workspaceId] ?? [];
    list.push({
      id: r.membershipId,
      workspaceId: r.workspaceId,
      userId: r.userId,
      role: (r.role === "owner" || r.role === "admin" ? r.role : "member") as WorkspaceRole,
      handle: r.handle,
      name: r.name,
      email: r.email ?? undefined,
      avatarText: r.avatarText,
      avatarTone: toAvatarTone(r.avatarTone),
      avatar: r.avatar ?? null,
      joinedAt: r.joinedAt.toISOString(),
    });
    grouped[r.workspaceId] = list;
  }
  return grouped;
}

export async function createWorkspaceRecord(input: {
  name: string;
  keyPrefix?: string;
  description?: string;
  ownerUser: AuthUser;
}): Promise<{ workspace: Workspace; defaultRoom: Room; welcomeMessage: ChatMessageItem }> {
  const now = new Date();
  const id = `ws-${randomUUID().slice(0, 8)}`;
  const normalizedPrefix = (input.keyPrefix || input.name)
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 4)
    .toUpperCase();
  const keyPrefix = normalizedPrefix.length >= 2 ? normalizedPrefix : "WS";

  const ownerMember = authUserToRoomMember(input.ownerUser, "owner");
  const members: RoomMember[] = [ownerMember, DEFAULT_PI_AGENT_MEMBER];
  const roomId = `room-${randomUUID().slice(0, 8)}`;
  const welcomeId = `msg-${randomUUID().slice(0, 8)}`;
  const welcomeContent = `已进入新工作区「${input.name.trim()}」。你可以邀请团队成员共同协作，或直接发消息与云端 Harness 对话。`;

  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id,
      name: input.name.trim(),
      keyPrefix,
      description: input.description?.trim() || null,
      taskCounter: 0,
      createdAt: now,
    });

    await tx
      .insert(workspaceMembers)
      .values({
        id: `wm-${randomUUID().slice(0, 8)}`,
        workspaceId: id,
        userId: input.ownerUser.id,
        role: "owner",
        createdAt: now,
      })
      .onConflictDoNothing();

    await tx
      .insert(agents)
      .values({
        id: `${DEFAULT_PI_AGENT_MEMBER.id}-${id}`,
        workspaceId: id,
        handle: DEFAULT_PI_AGENT_MEMBER.handle,
        name: DEFAULT_PI_AGENT_MEMBER.name,
        role: DEFAULT_KOVA_AGENT_MEMBER.role ?? "Kova 智能助手",
        avatarText: DEFAULT_PI_AGENT_MEMBER.avatarText,
        avatarTone: DEFAULT_PI_AGENT_MEMBER.avatarTone,
        isDefault: true,
        createdAt: now,
      })
      .onConflictDoNothing();

    await tx.insert(rooms).values({
      id: roomId,
      workspaceId: id,
      createdByUserId: input.ownerUser.id,
      isDefault: true,
      name: "综合讨论群",
      description: `${input.name.trim()} 的默认群聊`,
      members,
      createdAt: now,
      updatedAt: now,
    });

    await tx.insert(roomMessages).values({
      id: welcomeId,
      roomId,
      senderId: DEFAULT_PI_AGENT_MEMBER.id,
      senderName: DEFAULT_PI_AGENT_MEMBER.name,
      senderHandle: DEFAULT_PI_AGENT_MEMBER.handle,
      senderKind: "agent",
      content: welcomeContent,
      createdAt: now,
    });
  });

  await invalidateUserAuthCache(input.ownerUser.id);
  void initRoomCloudDirectory(id, roomId);

  const nowIso = now.toISOString();
  return {
    workspace: {
      id,
      name: input.name.trim(),
      keyPrefix,
      description: input.description?.trim() || undefined,
      createdAt: nowIso,
    },
    defaultRoom: {
      id: roomId,
      workspaceId: id,
      createdByUserId: input.ownerUser.id,
      isDefault: true,
      name: "综合讨论群",
      description: `${input.name.trim()} 的默认群聊`,
      members,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    welcomeMessage: {
      id: welcomeId,
      roomId,
      senderId: DEFAULT_PI_AGENT_MEMBER.id,
      senderName: DEFAULT_PI_AGENT_MEMBER.name,
      senderHandle: DEFAULT_PI_AGENT_MEMBER.handle,
      senderKind: "agent",
      content: welcomeContent,
      createdAt: nowIso,
    },
  };
}
