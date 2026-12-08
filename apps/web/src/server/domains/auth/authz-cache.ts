import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { authSessions, users, workspaceMembers } from "@/db/schema";
import { getRedis } from "@/server/infra/redis";
import type { AuthUser, WorkspaceRole } from "@kova/protocol";

const USER_AUTHZ_CACHE_PREFIX = "kova:authz:user:";
const SESSION_ACTIVE_CACHE_PREFIX = "kova:authz:sess:";
const AUTHZ_CACHE_TTL_SECONDS = 600;

export interface UserAuthSnapshot {
  tokenVersion: number;
  user: AuthUser;
  roles: Record<string, WorkspaceRole>;
}

export function mapUserRowToAuthUser(row: typeof users.$inferSelect): AuthUser {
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
    avatar: row.avatar ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizeWorkspaceRole(raw: string): WorkspaceRole {
  if (raw === "owner" || raw === "admin") return raw;
  return "member";
}

export async function getUserAuthSnapshot(userId: string): Promise<UserAuthSnapshot | null> {
  if (!userId) return null;
  const cacheKey = `${USER_AUTHZ_CACHE_PREFIX}${userId}`;

  try {
    const cached = await getRedis().get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as Partial<UserAuthSnapshot>;
      if (
        parsed &&
        typeof parsed.tokenVersion === "number" &&
        parsed.user &&
        parsed.roles &&
        typeof parsed.roles === "object"
      ) {
        return parsed as UserAuthSnapshot;
      }
    }
  } catch {
    // Fall back to PostgreSQL when Redis cache is unavailable
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) return null;

  const memberships = await db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));

  const roles: Record<string, WorkspaceRole> = {};
  for (const m of memberships) {
    roles[m.workspaceId] = normalizeWorkspaceRole(m.role);
  }

  const snapshot: UserAuthSnapshot = {
    tokenVersion: userRow.tokenVersion ?? 1,
    user: mapUserRowToAuthUser(userRow),
    roles,
  };

  try {
    await getRedis().set(cacheKey, JSON.stringify(snapshot), "EX", AUTHZ_CACHE_TTL_SECONDS);
  } catch {
    // Best-effort Redis cache write
  }

  return snapshot;
}

export async function invalidateUserAuthCache(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await getRedis().del(`${USER_AUTHZ_CACHE_PREFIX}${userId}`);
  } catch {
    // Best-effort cleanup
  }
}

export async function invalidateWorkspaceAuthCache(workspaceId: string): Promise<void> {
  if (!workspaceId) return;
  try {
    const rows = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    if (rows.length === 0) return;
    await getRedis().del(...rows.map((r) => `${USER_AUTHZ_CACHE_PREFIX}${r.userId}`));
  } catch {
    // Best-effort cleanup
  }
}

export async function markSessionActiveInCache(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await getRedis().set(
      `${SESSION_ACTIVE_CACHE_PREFIX}${sessionId}`,
      "1",
      "EX",
      AUTHZ_CACHE_TTL_SECONDS
    );
  } catch {
    // Best-effort cache
  }
}

export async function invalidateSessionActiveCache(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await getRedis().del(`${SESSION_ACTIVE_CACHE_PREFIX}${sessionId}`);
  } catch {
    // Best-effort cleanup
  }
}

export async function isAuthSessionActive(sessionId: string): Promise<boolean> {
  if (!sessionId) return false;
  const cacheKey = `${SESSION_ACTIVE_CACHE_PREFIX}${sessionId}`;

  try {
    const cached = await getRedis().get(cacheKey);
    if (cached === "1") return true;
    if (cached === "0") return false;
  } catch {
    // Fall back to DB check
  }

  const [row] = await db
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(and(eq(authSessions.id, sessionId), gt(authSessions.expiresAt, new Date())))
    .limit(1);

  const active = Boolean(row);
  try {
    await getRedis().set(cacheKey, active ? "1" : "0", "EX", active ? AUTHZ_CACHE_TTL_SECONDS : 60);
  } catch {
    // Best-effort cache write
  }
  return active;
}
