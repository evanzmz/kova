import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { authSessions, users } from "@/db/schema";
import type { AuthUser, WorkspaceRole } from "@kova/protocol";
import type { RoomMember } from "@/types/workbench";
import {
  getUserAuthSnapshot,
  invalidateSessionActiveCache,
  invalidateUserAuthCache,
  isAuthSessionActive,
  markSessionActiveInCache,
} from "./authz-cache";
import { ACCESS_TOKEN_TTL_SECONDS, signAccessJwt, verifyAccessJwt } from "./jwt";

export const ACCESS_COOKIE_NAME = "kova_access_token";
export const REFRESH_COOKIE_NAME = "kova_refresh_token";
/** Legacy opaque session cookie name kept for seamless migration on active sessions. */
export const SESSION_COOKIE_NAME = "kova_session";

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const REFRESH_ROTATION_GRACE_MS = 15 * 1000; // 15s grace window for concurrent browser requests
const LAST_SEEN_THROTTLE_MS = 10 * 60 * 1000; // 10 minutes

export interface AuthSessionContext {
  user: AuthUser;
  sessionId: string;
  rolesByWorkspace: Record<string, WorkspaceRole>;
  refreshed: boolean;
}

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
  if (
    error instanceof Error &&
    "statusCode" in error &&
    typeof (error as { statusCode?: unknown }).statusCode === "number"
  ) {
    const status = (error as { statusCode: number }).statusCode;
    return NextResponse.json({ error: error.message }, { status });
  }
  const message = error instanceof Error ? error.message : fallbackMessage;
  return NextResponse.json({ error: message }, { status: 500 });
}

function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function resolveCookieSecureFlag(): boolean {
  return (
    process.env.KOVA_COOKIE_SECURE === "true" ||
    (process.env.NODE_ENV === "production" && process.env.KOVA_COOKIE_SECURE !== "false")
  );
}

export async function createAuthSession(
  userId: string,
  options?: { userAgent?: string }
): Promise<{
  sessionId: string;
  rawToken: string;
  accessJwt: string;
  expiresAt: Date;
}> {
  const sessionId = `sess-${randomUUID().slice(0, 12)}`;
  const rawToken = `rt_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);

  const [userRow] = await db
    .select({ tokenVersion: users.tokenVersion })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const tokenVersion = userRow?.tokenVersion ?? 1;

  await db.insert(authSessions).values({
    id: sessionId,
    userId,
    tokenHash,
    userAgent: options?.userAgent?.slice(0, 256) ?? null,
    expiresAt,
    lastSeenAt: now,
    createdAt: now,
  });

  const accessJwt = await signAccessJwt({ userId, sessionId, tokenVersion });
  await markSessionActiveInCache(sessionId);

  return { sessionId, rawToken, accessJwt, expiresAt };
}

export async function setAuthCookies(params: {
  accessJwt: string;
  rawRefreshToken?: string;
  refreshExpiresAt?: Date;
}): Promise<void> {
  const cookieStore = await cookies();
  const isSecure = resolveCookieSecureFlag();

  cookieStore.set(ACCESS_COOKIE_NAME, params.accessJwt, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: ACCESS_TOKEN_TTL_SECONDS,
  });

  if (params.rawRefreshToken && params.refreshExpiresAt) {
    cookieStore.set(REFRESH_COOKIE_NAME, params.rawRefreshToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecure,
      path: "/",
      expires: params.refreshExpiresAt,
    });
  }

  // Clear legacy opaque cookie once dual cookies are written
  if (cookieStore.has(SESSION_COOKIE_NAME)) {
    cookieStore.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecure,
      path: "/",
      maxAge: 0,
    });
  }
}

export async function clearAuthCookies(): Promise<void> {
  const cookieStore = await cookies();
  const isSecure = resolveCookieSecureFlag();
  for (const name of [ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME, SESSION_COOKIE_NAME]) {
    cookieStore.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecure,
      path: "/",
      maxAge: 0,
    });
  }
}

export async function deleteSessionByRawToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  const deleted = await db
    .delete(authSessions)
    .where(or(eq(authSessions.tokenHash, tokenHash), eq(authSessions.prevTokenHash, tokenHash)))
    .returning({ id: authSessions.id });
  await Promise.all(deleted.map((row) => invalidateSessionActiveCache(row.id)));
}

export async function deleteSessionById(sessionId: string): Promise<void> {
  if (!sessionId) return;
  await db.delete(authSessions).where(eq(authSessions.id, sessionId));
  await invalidateSessionActiveCache(sessionId);
}

export async function revokeAllSessionsForUser(userId: string): Promise<void> {
  const [userRow] = await db
    .select({ tokenVersion: users.tokenVersion })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (userRow) {
    await db
      .update(users)
      .set({ tokenVersion: (userRow.tokenVersion ?? 1) + 1, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }
  const removed = await db
    .delete(authSessions)
    .where(eq(authSessions.userId, userId))
    .returning({ id: authSessions.id });
  await Promise.all([
    invalidateUserAuthCache(userId),
    ...removed.map((row) => invalidateSessionActiveCache(row.id)),
  ]);
}

async function rotateSessionFromRefreshToken(
  rawRefreshToken: string
): Promise<AuthSessionContext | null> {
  const presentedHash = hashSessionToken(rawRefreshToken);
  const now = new Date();

  const [activeRow] = await db
    .select()
    .from(authSessions)
    .where(and(eq(authSessions.tokenHash, presentedHash), gt(authSessions.expiresAt, now)))
    .limit(1);

  if (activeRow) {
    const snapshot = await getUserAuthSnapshot(activeRow.userId);
    if (!snapshot) return null;

    const nextRawToken = `rt_${randomBytes(32).toString("base64url")}`;
    const nextTokenHash = hashSessionToken(nextRawToken);
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TTL_MS);

    await db
      .update(authSessions)
      .set({
        prevTokenHash: presentedHash,
        tokenHash: nextTokenHash,
        rotatedAt: now,
        expiresAt: nextExpiresAt,
        lastSeenAt: now,
      })
      .where(eq(authSessions.id, activeRow.id));

    const accessJwt = await signAccessJwt({
      userId: snapshot.user.id,
      sessionId: activeRow.id,
      tokenVersion: snapshot.tokenVersion,
    });
    await markSessionActiveInCache(activeRow.id);

    try {
      await setAuthCookies({
        accessJwt,
        rawRefreshToken: nextRawToken,
        refreshExpiresAt: nextExpiresAt,
      });
    } catch {
      // Ignore if called in a read-only rendering context
    }

    return {
      user: snapshot.user,
      sessionId: activeRow.id,
      rolesByWorkspace: snapshot.roles,
      refreshed: true,
    };
  }

  // Check if presented token matches a recently rotated token (concurrent request grace window)
  const [prevRow] = await db
    .select()
    .from(authSessions)
    .where(and(eq(authSessions.prevTokenHash, presentedHash), gt(authSessions.expiresAt, now)))
    .limit(1);

  if (!prevRow) {
    return null;
  }

  const rotatedAtMs = prevRow.rotatedAt?.getTime() ?? 0;
  if (now.getTime() - rotatedAtMs > REFRESH_ROTATION_GRACE_MS) {
    // Suspected refresh token reuse outside grace window: revoke the compromised session
    await deleteSessionById(prevRow.id);
    return null;
  }

  const snapshot = await getUserAuthSnapshot(prevRow.userId);
  if (!snapshot) return null;

  const accessJwt = await signAccessJwt({
    userId: snapshot.user.id,
    sessionId: prevRow.id,
    tokenVersion: snapshot.tokenVersion,
  });
  try {
    await setAuthCookies({ accessJwt });
  } catch {
    // Ignore read-only context
  }

  return {
    user: snapshot.user,
    sessionId: prevRow.id,
    rolesByWorkspace: snapshot.roles,
    refreshed: true,
  };
}

/**
 * Explicitly rotates the refresh session from cookies and mints a fresh Access JWT + Refresh token.
 */
export async function refreshAuthSessionFromCookies(): Promise<AuthSessionContext | null> {
  const cookieStore = await cookies();
  const refreshToken =
    cookieStore.get(REFRESH_COOKIE_NAME)?.value?.trim() ||
    cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!refreshToken) return null;

  const ctx = await rotateSessionFromRefreshToken(refreshToken);
  if (!ctx) {
    try {
      await clearAuthCookies();
    } catch {
      // Ignore read-only context
    }
  }
  return ctx;
}

/**
 * Resolves the currently authenticated user context using:
 * 1. `Authorization: Bearer <access_jwt>` (for API / future desktop / mobile clients)
 * 2. HttpOnly `kova_access_token` JWT cookie + Redis authz snapshot
 * 3. HttpOnly `kova_refresh_token` (or legacy `kova_session`) rotation fallback
 */
export async function resolveAuthSessionContext(
  request?: Request
): Promise<AuthSessionContext | null> {
  // 1. Optional Bearer Access JWT header
  const authHeader = request?.headers.get("authorization") ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && bearer.includes(".") && !bearer.startsWith("mrt_")) {
      const claims = await verifyAccessJwt(bearer);
      if (claims) {
        const [snapshot, sessionActive] = await Promise.all([
          getUserAuthSnapshot(claims.userId),
          isAuthSessionActive(claims.sessionId),
        ]);
        if (snapshot && sessionActive && snapshot.tokenVersion === claims.tokenVersion) {
          return {
            user: snapshot.user,
            sessionId: claims.sessionId,
            rolesByWorkspace: snapshot.roles,
            refreshed: false,
          };
        }
      }
      return null;
    }
  }

  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_COOKIE_NAME)?.value?.trim();

  // 2. Fast-path stateless Access JWT + Redis snapshot verification
  if (accessToken) {
    const claims = await verifyAccessJwt(accessToken);
    if (claims) {
      const [snapshot, sessionActive] = await Promise.all([
        getUserAuthSnapshot(claims.userId),
        isAuthSessionActive(claims.sessionId),
      ]);
      if (snapshot && sessionActive && snapshot.tokenVersion === claims.tokenVersion) {
        // Best-effort throttled lastSeenAt update without blocking request
        void db
          .update(authSessions)
          .set({ lastSeenAt: new Date() })
          .where(
            and(
              eq(authSessions.id, claims.sessionId),
              gt(authSessions.expiresAt, new Date(Date.now() - LAST_SEEN_THROTTLE_MS))
            )
          )
          .catch(() => {});

        return {
          user: snapshot.user,
          sessionId: claims.sessionId,
          rolesByWorkspace: snapshot.roles,
          refreshed: false,
        };
      }
    }
  }

  // 3. Refresh token rotation fallback (handles expired Access JWT & legacy `kova_session`)
  const refreshToken =
    cookieStore.get(REFRESH_COOKIE_NAME)?.value?.trim() ||
    cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!refreshToken) return null;

  return rotateSessionFromRefreshToken(refreshToken);
}

/**
 * Resolves the currently authenticated user from JWT / Refresh session cookies.
 */
export async function getCurrentAuthUser(request?: Request): Promise<AuthUser | null> {
  const ctx = await resolveAuthSessionContext(request);
  return ctx?.user ?? null;
}

/**
 * Requires an authenticated session user; throws `AuthError(401)` otherwise.
 */
export async function requireAuthUser(request?: Request): Promise<AuthUser> {
  const user = await getCurrentAuthUser(request);
  if (!user) {
    throw new AuthError("请先登录后再访问工作台", 401);
  }
  return user;
}

export async function listUserWorkspaceIds(userId: string): Promise<string[]> {
  const snapshot = await getUserAuthSnapshot(userId);
  if (!snapshot) return [];
  return Object.keys(snapshot.roles);
}

export async function getWorkspaceMembershipRole(
  userId: string,
  workspaceId: string
): Promise<WorkspaceRole | null> {
  const snapshot = await getUserAuthSnapshot(userId);
  return snapshot?.roles[workspaceId] ?? null;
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

export function isRoomThreadOwner(
  thread: { createdByUserId?: string | null },
  userId: string
): boolean {
  return Boolean(userId && thread.createdByUserId && thread.createdByUserId === userId);
}

export function requireRoomThreadOwner(
  thread: { createdByUserId?: string | null },
  userId: string
): void {
  if (!isRoomThreadOwner(thread, userId)) {
    throw new AuthError("仅该二级会话的发起人可查看和操作", 403);
  }
}

export function isTaskSessionOwner(
  session: { createdByUserId?: string | null },
  userId: string
): boolean {
  return Boolean(userId && session.createdByUserId && session.createdByUserId === userId);
}

export function requireTaskSessionOwner(
  session: { createdByUserId?: string | null },
  userId: string
): void {
  if (!isTaskSessionOwner(session, userId)) {
    throw new AuthError("仅该任务会话的创建人可查看和操作", 403);
  }
}
