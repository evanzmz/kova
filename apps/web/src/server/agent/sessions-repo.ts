import { randomUUID } from "node:crypto";
import { eq, like, or } from "drizzle-orm";
import { db } from "@/db";
import { harnessSessions } from "@/db/schema";
import type { ExecutionSurface } from "@kova/protocol";

export interface HarnessSessionRecord {
  scopeKey: string;
  scopeType: ExecutionSurface;
  workspaceId: string;
  externalSessionId: string;
  workingDirectory?: string;
  lastModelLabel?: string;
  updatedAt: string;
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export async function getHarnessSessionRecord(
  scopeKey: string
): Promise<HarnessSessionRecord | null> {
  const [row] = await db
    .select()
    .from(harnessSessions)
    .where(eq(harnessSessions.scopeKey, scopeKey))
    .limit(1);
  if (!row) return null;
  return {
    scopeKey: row.scopeKey,
    scopeType: row.scopeType as HarnessSessionRecord["scopeType"],
    workspaceId: row.workspaceId,
    externalSessionId: row.externalSessionId,
    workingDirectory: row.workingDirectory ?? undefined,
    lastModelLabel: row.lastModelLabel ?? undefined,
    updatedAt: toIso(row.updatedAt),
  };
}

export async function getOrCreateHarnessSessionId(
  scopeKey: string,
  scopeType: ExecutionSurface,
  workspaceId: string,
  workingDirectory?: string
): Promise<string> {
  const existing = await getHarnessSessionRecord(scopeKey);
  if (existing) {
    if (
      workingDirectory &&
      existing.workingDirectory &&
      existing.workingDirectory !== workingDirectory
    ) {
      // Directory changed on an existing scope: mint a fresh CLI session pointer so resume never mismatches cwd
      const sanitizedScope = scopeKey.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 48);
      const nextSessionId = `kova-${sanitizedScope}-${randomUUID().slice(0, 8)}`;
      await db
        .update(harnessSessions)
        .set({
          externalSessionId: nextSessionId,
          workingDirectory,
          updatedAt: new Date(),
        })
        .where(eq(harnessSessions.scopeKey, scopeKey));
      return nextSessionId;
    }
    if (workingDirectory && !existing.workingDirectory) {
      await db
        .update(harnessSessions)
        .set({ workingDirectory, updatedAt: new Date() })
        .where(eq(harnessSessions.scopeKey, scopeKey));
    }
    return existing.externalSessionId;
  }

  const sanitizedScope = scopeKey.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 48);
  const externalSessionId = `kova-${sanitizedScope}-${randomUUID().slice(0, 8)}`;
  const now = new Date();

  await db
    .insert(harnessSessions)
    .values({
      scopeKey,
      scopeType,
      workspaceId,
      externalSessionId,
      workingDirectory: workingDirectory ?? null,
      updatedAt: now,
    })
    .onConflictDoNothing();

  const reloaded = await getHarnessSessionRecord(scopeKey);
  return reloaded?.externalSessionId ?? externalSessionId;
}

/**
 * Resolves the stored external CLI session ID for non-Pi drivers (`codex`, `claude`, `agy`, etc.).
 * Automatically invalidates and clears the stale session pointer if the effective `cwd` changed,
 * preventing CLI resume errors against a different project folder.
 */
export async function resolveOrInvalidateCliSessionForCwd(
  scopeKey: string,
  workingDirectory?: string
): Promise<string | undefined> {
  const existing = await getHarnessSessionRecord(scopeKey);
  if (!existing) return undefined;
  if (
    workingDirectory &&
    existing.workingDirectory &&
    existing.workingDirectory !== workingDirectory
  ) {
    await db.delete(harnessSessions).where(eq(harnessSessions.scopeKey, scopeKey));
    return undefined;
  }
  if (workingDirectory && !existing.workingDirectory) {
    await db
      .update(harnessSessions)
      .set({ workingDirectory, updatedAt: new Date() })
      .where(eq(harnessSessions.scopeKey, scopeKey));
  }
  return existing.externalSessionId;
}

export async function updateHarnessSessionMeta(
  scopeKey: string,
  patch: {
    externalSessionId?: string;
    workingDirectory?: string;
    lastModelLabel?: string;
    scopeType?: ExecutionSurface;
    workspaceId?: string;
  }
): Promise<void> {
  const now = new Date();
  const trimmedSessionId = patch.externalSessionId?.trim();
  const trimmedModelLabel = patch.lastModelLabel?.trim();
  const trimmedWorkingDir = patch.workingDirectory?.trim();

  const existing = await getHarnessSessionRecord(scopeKey);
  if (!existing) {
    if (trimmedSessionId && patch.scopeType && patch.workspaceId) {
      await db
        .insert(harnessSessions)
        .values({
          scopeKey,
          scopeType: patch.scopeType,
          workspaceId: patch.workspaceId,
          externalSessionId: trimmedSessionId,
          workingDirectory: trimmedWorkingDir ?? null,
          lastModelLabel: trimmedModelLabel ?? null,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
    return;
  }

  const updates: Partial<typeof harnessSessions.$inferInsert> = {
    updatedAt: now,
  };
  if (trimmedSessionId) {
    updates.externalSessionId = trimmedSessionId;
  }
  if (trimmedWorkingDir) {
    updates.workingDirectory = trimmedWorkingDir;
  }
  if (trimmedModelLabel) {
    updates.lastModelLabel = trimmedModelLabel;
  }
  await db.update(harnessSessions).set(updates).where(eq(harnessSessions.scopeKey, scopeKey));
}

export async function deleteHarnessSession(scopeKey: string): Promise<void> {
  await db
    .delete(harnessSessions)
    .where(
      or(
        eq(harnessSessions.scopeKey, scopeKey),
        like(harnessSessions.scopeKey, `${scopeKey}::rt:%`)
      )
    );
}
