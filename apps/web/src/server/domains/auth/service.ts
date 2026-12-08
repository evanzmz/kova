import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import {
  agents,
  rooms,
  secretaryMessages,
  users,
  workspaceInvites,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import type {
  AuthUser,
  InvitePreviewInfo,
  WorkspaceInviteItem,
  WorkspaceMemberItem,
  WorkspaceRole,
} from "@kova/protocol";
import type { RoomMember } from "@/types/workbench";
import { hashPassword, verifyPassword } from "./password";
import {
  AuthError,
  clearSessionCookie,
  createAuthSession,
  deleteSessionByRawToken,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from "./session";

const AVATAR_TONES: ReadonlyArray<AuthUser["avatarTone"]> = [
  "blue",
  "emerald",
  "amber",
  "violet",
  "neutral",
];

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function pickAvatarTone(seed: string): AuthUser["avatarTone"] {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function deriveHandleCandidate(name: string, email: string): string {
  const fromName = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 20);
  if (fromName.length >= 2) return fromName;

  const fromEmail = email
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 20);
  if (fromEmail.length >= 2) return fromEmail;

  return `user-${randomUUID().slice(0, 6)}`;
}

async function allocateUniqueHandle(name: string, email: string): Promise<string> {
  const base = deriveHandleCandidate(name, email);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${randomBytes(2).toString("hex")}`;
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.handle, candidate))
      .limit(1);
    if (!existing) return candidate;
  }
  return `user-${randomUUID().slice(0, 8)}`;
}

function toRoomMember(user: AuthUser, role: WorkspaceRole): RoomMember {
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    kind: "human",
    role: role === "owner" ? "Owner" : role === "admin" ? "Admin" : "Member",
    avatarText: user.avatarText,
    avatarTone: user.avatarTone,
  };
}

/**
 * Adds a workspace member to the `members` array of all rooms in that workspace
 * (deduplicating by userId) so `@handle` mentions and sender avatars stay accurate.
 */
export async function syncUserIntoWorkspaceRooms(
  workspaceId: string,
  user: AuthUser,
  role: WorkspaceRole
): Promise<void> {
  const wsRooms = await db.select().from(rooms).where(eq(rooms.workspaceId, workspaceId));
  const memberEntry = toRoomMember(user, role);

  for (const room of wsRooms) {
    const current = Array.isArray(room.members) ? room.members : [];
    const exists = current.some((m) => m.id === user.id || m.handle === user.handle);
    if (exists) continue;

    // Place human members ahead of agent members cleanly
    const humans = current.filter((m) => m.kind === "human");
    const agentList = current.filter((m) => m.kind === "agent");
    const nextMembers = [...humans, memberEntry, ...agentList];

    await db
      .update(rooms)
      .set({ members: nextMembers, updatedAt: new Date() })
      .where(eq(rooms.id, room.id));
  }
}

export async function hasAnyRegisteredUser(): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(isNotNull(users.passwordHash))
    .limit(1);
  return Boolean(row);
}

async function createStarterWorkspaceForUser(user: AuthUser): Promise<string> {
  const now = new Date();
  const wsId = `ws-${randomUUID().slice(0, 8)}`;
  const roomId = `room-${randomUUID().slice(0, 8)}`;
  const wsName = `${user.name} 的工作区`;
  const keyPrefix = "MZ";

  const defaultRoomMembers: RoomMember[] = [
    toRoomMember(user, "owner"),
    {
      id: "member-agent-kova",
      handle: "kova",
      name: "Kova",
      kind: "agent",
      role: "Kova 智能助手",
      avatarText: "Kv",
      avatarTone: "violet",
      agentSource: "default",
    },
  ];

  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id: wsId,
      name: wsName,
      keyPrefix,
      description: "团队与 AI 协同工作区",
      taskCounter: 0,
      createdAt: now,
    });

    await tx.insert(workspaceMembers).values({
      id: `wm-${randomUUID().slice(0, 8)}`,
      workspaceId: wsId,
      userId: user.id,
      role: "owner",
      createdAt: now,
    });

    await tx.insert(agents).values({
      id: `agent-${wsId}-kova`,
      workspaceId: wsId,
      handle: "kova",
      name: "Kova",
      role: "Kova 智能助手",
      avatarText: "Kv",
      avatarTone: "violet",
      isDefault: true,
      createdAt: now,
    });

    await tx.insert(rooms).values({
      id: roomId,
      workspaceId: wsId,
      name: "综合讨论",
      description: "产品、研发与 AI 实时协作群聊",
      members: defaultRoomMembers,
      createdAt: now,
      updatedAt: now,
    });
  });

  return wsId;
}

/**
 * Claims any pre-existing single-user workspaces when the very first team admin registers,
 * so local development data seamlessly carries over into multi-user mode.
 */
async function claimExistingWorkspacesForFirstOwner(user: AuthUser): Promise<number> {
  const existingWorkspaces = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .orderBy(asc(workspaces.createdAt));

  if (existingWorkspaces.length === 0) return 0;

  const now = new Date();
  for (const ws of existingWorkspaces) {
    await db
      .insert(workspaceMembers)
      .values({
        id: `wm-${randomUUID().slice(0, 8)}`,
        workspaceId: ws.id,
        userId: user.id,
        role: "owner",
        createdAt: now,
      })
      .onConflictDoNothing();

    await syncUserIntoWorkspaceRooms(ws.id, user, "owner");
  }

  // Carry over any legacy `user-me` secretary messages to the first owner cleanly
  await db
    .update(secretaryMessages)
    .set({ userId: user.id })
    .where(eq(secretaryMessages.userId, "user-me"));

  return existingWorkspaces.length;
}

export async function registerUserWithEmail(input: {
  email: string;
  password: string;
  name: string;
  inviteCode?: string;
}): Promise<{ user: AuthUser; joinedWorkspaceId?: string }> {
  const email = normalizeEmail(input.email ?? "");
  const password = input.password ?? "";
  const name = input.name?.trim() ?? "";
  const inviteCode = input.inviteCode?.trim() || undefined;

  if (!isValidEmail(email)) {
    throw new AuthError("请输入有效的邮箱地址", 400);
  }
  if (password.length < 6) {
    throw new AuthError("密码长度至少为 6 位", 400);
  }
  if (!name || name.length > 48) {
    throw new AuthError("请输入 1~48 个字符的昵称", 400);
  }

  // Pre-validate invite code before creating the user account
  if (inviteCode) {
    const preview = await previewWorkspaceInvite(inviteCode);
    if (!preview || !preview.valid) {
      throw new AuthError(preview?.reason || "邀请链接无效或已过期", 400);
    }
  }

  const [existingEmail] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existingEmail) {
    throw new AuthError("该邮箱已被注册，请直接登录", 409);
  }

  const isFirstRegistered = !(await hasAnyRegisteredUser());
  const userId = `u-${randomUUID().slice(0, 10)}`;
  const handle = await allocateUniqueHandle(name, email);
  const avatarText = name.slice(0, 1).toUpperCase() || "U";
  const avatarTone = pickAvatarTone(email);
  const passwordHash = hashPassword(password);
  const now = new Date();

  const [inserted] = await db
    .insert(users)
    .values({
      id: userId,
      handle,
      name,
      email,
      passwordHash,
      avatarText,
      avatarTone,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  const authUser: AuthUser = {
    id: inserted.id,
    handle: inserted.handle,
    name: inserted.name,
    email: inserted.email ?? null,
    avatarText: inserted.avatarText,
    avatarTone,
    createdAt: inserted.createdAt.toISOString(),
  };

  let joinedWorkspaceId: string | undefined;

  if (inviteCode) {
    const accepted = await acceptWorkspaceInvite({ user: authUser, code: inviteCode });
    joinedWorkspaceId = accepted.workspaceId;
  } else if (isFirstRegistered) {
    const claimedCount = await claimExistingWorkspacesForFirstOwner(authUser);
    if (claimedCount === 0) {
      joinedWorkspaceId = await createStarterWorkspaceForUser(authUser);
    }
  } else {
    joinedWorkspaceId = await createStarterWorkspaceForUser(authUser);
  }

  const session = await createAuthSession(authUser.id);
  await setSessionCookie(session.rawToken, session.expiresAt);

  return { user: authUser, joinedWorkspaceId };
}

export async function loginUserWithEmail(input: {
  email: string;
  password: string;
  inviteCode?: string;
}): Promise<{ user: AuthUser; joinedWorkspaceId?: string }> {
  const email = normalizeEmail(input.email ?? "");
  const password = input.password ?? "";
  const inviteCode = input.inviteCode?.trim() || undefined;

  if (!isValidEmail(email) || !password) {
    throw new AuthError("请输入邮箱和密码", 400);
  }

  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!row || !verifyPassword(password, row.passwordHash)) {
    throw new AuthError("邮箱或密码不正确", 401);
  }

  const tone = row.avatarTone;
  const avatarTone: AuthUser["avatarTone"] =
    tone === "blue" || tone === "violet" || tone === "emerald" || tone === "amber"
      ? tone
      : "neutral";

  const authUser: AuthUser = {
    id: row.id,
    handle: row.handle,
    name: row.name,
    email: row.email ?? null,
    avatarText: row.avatarText,
    avatarTone,
    createdAt: row.createdAt.toISOString(),
  };

  let joinedWorkspaceId: string | undefined;
  if (inviteCode) {
    const accepted = await acceptWorkspaceInvite({ user: authUser, code: inviteCode });
    joinedWorkspaceId = accepted.workspaceId;
  }

  const session = await createAuthSession(authUser.id);
  await setSessionCookie(session.rawToken, session.expiresAt);

  return { user: authUser, joinedWorkspaceId };
}

export async function logoutCurrentUser(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (rawToken) {
    await deleteSessionByRawToken(rawToken).catch(() => {});
  }
  await clearSessionCookie();
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberItem[]> {
  const rows = await db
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
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.createdAt));

  return rows.map((r) => ({
    id: r.membershipId,
    workspaceId: r.workspaceId,
    userId: r.userId,
    role: (r.role === "owner" || r.role === "admin" ? r.role : "member") as WorkspaceRole,
    handle: r.handle,
    name: r.name,
    email: r.email ?? undefined,
    avatarText: r.avatarText,
    avatarTone: (r.avatarTone === "blue" ||
    r.avatarTone === "violet" ||
    r.avatarTone === "emerald" ||
    r.avatarTone === "amber"
      ? r.avatarTone
      : "neutral") as AuthUser["avatarTone"],
    joinedAt: r.joinedAt.toISOString(),
  }));
}

export async function listWorkspaceInvites(workspaceId: string): Promise<WorkspaceInviteItem[]> {
  const rows = await db
    .select({
      invite: workspaceInvites,
      creatorName: users.name,
    })
    .from(workspaceInvites)
    .leftJoin(users, eq(workspaceInvites.createdByUserId, users.id))
    .where(eq(workspaceInvites.workspaceId, workspaceId))
    .orderBy(desc(workspaceInvites.createdAt));

  return rows.map(({ invite, creatorName }) => ({
    id: invite.id,
    workspaceId: invite.workspaceId,
    code: invite.code,
    role: invite.role === "admin" ? "admin" : "member",
    maxUses: invite.maxUses ?? undefined,
    useCount: invite.useCount,
    expiresAt: invite.expiresAt ? invite.expiresAt.toISOString() : undefined,
    revokedAt: invite.revokedAt ? invite.revokedAt.toISOString() : undefined,
    createdByUserId: invite.createdByUserId,
    createdByName: creatorName ?? "管理员",
    invitePath: `/invite/${invite.code}`,
    createdAt: invite.createdAt.toISOString(),
  }));
}

export async function createWorkspaceInvite(params: {
  workspaceId: string;
  createdByUserId: string;
  role?: "admin" | "member";
  expiresInHours?: number | null;
  maxUses?: number | null;
}): Promise<WorkspaceInviteItem> {
  const role: "admin" | "member" = params.role === "admin" ? "admin" : "member";
  const code = `inv_${randomBytes(9).toString("base64url")}`;
  const now = new Date();
  const expiresAt =
    typeof params.expiresInHours === "number" && params.expiresInHours > 0
      ? new Date(now.getTime() + params.expiresInHours * 3600 * 1000)
      : null;
  const maxUses =
    typeof params.maxUses === "number" && params.maxUses > 0 ? Math.floor(params.maxUses) : null;

  const [inserted] = await db
    .insert(workspaceInvites)
    .values({
      id: `winv-${randomUUID().slice(0, 8)}`,
      workspaceId: params.workspaceId,
      createdByUserId: params.createdByUserId,
      code,
      role,
      maxUses,
      useCount: 0,
      expiresAt,
      createdAt: now,
    })
    .returning();

  const [creator] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, params.createdByUserId))
    .limit(1);

  return {
    id: inserted.id,
    workspaceId: inserted.workspaceId,
    code: inserted.code,
    role: inserted.role === "admin" ? "admin" : "member",
    maxUses: inserted.maxUses ?? undefined,
    useCount: inserted.useCount,
    expiresAt: inserted.expiresAt ? inserted.expiresAt.toISOString() : undefined,
    createdByUserId: inserted.createdByUserId,
    createdByName: creator?.name ?? "管理员",
    invitePath: `/invite/${inserted.code}`,
    createdAt: inserted.createdAt.toISOString(),
  };
}

export async function revokeWorkspaceInvite(workspaceId: string, inviteId: string): Promise<void> {
  await db
    .update(workspaceInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, workspaceId)));
}

export async function previewWorkspaceInvite(code: string): Promise<InvitePreviewInfo | null> {
  const cleanCode = code.trim();
  if (!cleanCode) return null;

  const [row] = await db
    .select({
      invite: workspaceInvites,
      workspaceName: workspaces.name,
      inviterName: users.name,
    })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaceInvites.workspaceId, workspaces.id))
    .leftJoin(users, eq(workspaceInvites.createdByUserId, users.id))
    .where(eq(workspaceInvites.code, cleanCode))
    .limit(1);

  if (!row) return null;

  const { invite } = row;
  let valid = true;
  let reason: string | undefined;

  if (invite.revokedAt) {
    valid = false;
    reason = "该邀请链接已被管理员吊销";
  } else if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
    valid = false;
    reason = "该邀请链接已过期";
  } else if (invite.maxUses !== null && invite.useCount >= invite.maxUses) {
    valid = false;
    reason = "该邀请链接已达到最大使用人数";
  }

  return {
    code: invite.code,
    workspaceId: invite.workspaceId,
    workspaceName: row.workspaceName,
    role: invite.role === "admin" ? "admin" : "member",
    inviterName: row.inviterName ?? "管理员",
    valid,
    reason,
  };
}

export async function acceptWorkspaceInvite(params: {
  user: AuthUser;
  code: string;
}): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  const preview = await previewWorkspaceInvite(params.code);
  if (!preview) {
    throw new AuthError("邀请链接不存在", 404);
  }
  if (!preview.valid) {
    throw new AuthError(preview.reason || "邀请链接无效或已过期", 400);
  }

  const [existingMembership] = await db
    .select({ id: workspaceMembers.id, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, preview.workspaceId),
        eq(workspaceMembers.userId, params.user.id)
      )
    )
    .limit(1);

  if (!existingMembership) {
    await db.transaction(async (tx) => {
      await tx
        .insert(workspaceMembers)
        .values({
          id: `wm-${randomUUID().slice(0, 8)}`,
          workspaceId: preview.workspaceId,
          userId: params.user.id,
          role: preview.role,
          createdAt: new Date(),
        })
        .onConflictDoNothing();

      await tx
        .update(workspaceInvites)
        .set({ useCount: sql`${workspaceInvites.useCount} + 1` })
        .where(eq(workspaceInvites.code, preview.code));
    });
  }

  const effectiveRole: WorkspaceRole =
    existingMembership?.role === "owner" || existingMembership?.role === "admin"
      ? existingMembership.role
      : preview.role;

  await publishWorkbenchEvent({
    type: "workspace_members_changed",
    workspaceId: preview.workspaceId,
  });

  return {
    workspaceId: preview.workspaceId,
    workspaceName: preview.workspaceName,
    role: effectiveRole,
  };
}
