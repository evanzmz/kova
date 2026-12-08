import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { authSessions, users, workspaceMembers } from "@/db/schema";
import type { AuthUser, WorkspaceRole } from "@kova/protocol";
import type { RoomMember } from "@/types/workbench";

export const SESSION_COOKIE_NAME = "kova_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const LAST_SEEN_THROTTLE_MS = 10 * 60 * 1000; // 10 minutes

export class AuthError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

export function authErrorResponse(
  error: unknown,
  fallbackMessage = "操作失败"
): NextResponse<{ error: string }> {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode });
  }
  const message = error instanceof Error ? error.message : fallbackMessage;
  return NextResponse.json({ error: message }, { status: 500 });
}

function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function mapUserRow(row: typeof users.$inferSelect): AuthUser {
  const tone = row.avatarTone;
  const avatarTone: AuthUser["avatarTone"] =
    tone === "blue" || tone === "violet" || tone === "emerald" || tone === "amber"
      ? tone
      : "neutral";
  return {
    id: row.id,
    handle: row.handle,
    name: row.name,
    email: row.email ?? null,
    avatarText: row.avatarText,
    avatarTone,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createAuthSession(userId: string): Promise<{
  sessionId: string;
  rawToken: string;
  expiresAt: Date;
}> {
  const sessionId = `sess-${randomUUID().slice(0, 12)}`;
  const rawToken = `ms_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.insert(authSessions).values({
    id: sessionId,
    userId,
    tokenHash,
    expiresAt,
    lastSeenAt: now,
    createdAt: now,
  });

  return { sessionId, rawToken, expiresAt };
}

export async function setSessionCookie(rawToken: string, expiresAt: Date): Promise<void> {
  const cookieStore = await cookies();
  const isSecure =
    process.env.KOVA_COOKIE_SECURE === "true" ||
    (process.env.NODE_ENV === "production" && process.env.KOVA_COOKIE_SECURE !== "false");

  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function deleteSessionByRawToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash));
}

/**
 * Resolves the currently authenticated user from the `kova_session` HttpOnly cookie.
 */
export async function getCurrentAuthUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      sessionId: authSessions.id,
      lastSeenAt: authSessions.lastSeenAt,
      user: users,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .where(and(eq(authSessions.tokenHash, tokenHash), gt(authSessions.expiresAt, now)))
    .limit(1);

  if (!row) return null;

  if (now.getTime() - row.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS) {
    void db
      .update(authSessions)
      .set({ lastSeenAt: now })
      .where(eq(authSessions.id, row.sessionId))
      .catch(() => {});
  }

  return mapUserRow(row.user);
}

/**
 * Requires an authenticated session user; throws `AuthError(401)` otherwise.
 */
export async function requireAuthUser(): Promise<AuthUser> {
  const user = await getCurrentAuthUser();
  if (!user) {
    throw new AuthError("请先登录后再访问工作台", 401);
  }
  return user;
}

export async function listUserWorkspaceIds(userId: string): Promise<string[]> {
  const rows = await db
    .select({ workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));
  return rows.map((r) => r.workspaceId);
}

export async function getWorkspaceMembershipRole(
  userId: string,
  workspaceId: string
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  if (row.role === "owner" || row.role === "admin") return row.role;
  return "member";
}

export async function requireWorkspaceMember(
  userId: string,
  workspaceId: string
): Promise<WorkspaceRole> {
  const role = await getWorkspaceMembershipRole(userId, workspaceId);
  if (!role) {
    throw new AuthError("你不是该工作区的成员，无权访问", 403);
  }
  return role;
}

export async function requireWorkspaceAdmin(
  userId: string,
  workspaceId: string
): Promise<WorkspaceRole> {
  const role = await requireWorkspaceMember(userId, workspaceId);
  if (role !== "owner" && role !== "admin") {
    throw new AuthError("此操作需要工作区管理员权限", 403);
  }
  return role;
}

export function isUserRoomMember(room: { members?: RoomMember[] | null }, userId: string): boolean {
  if (!userId) return false;
  const members = Array.isArray(room.members) ? room.members : [];
  return members.some((m) => m.kind === "human" && m.id === userId);
}

export function requireRoomMember(room: { members?: RoomMember[] | null }, userId: string): void {
  if (!isUserRoomMember(room, userId)) {
    throw new AuthError("你不是该群聊的成员，无权访问", 403);
  }
}
