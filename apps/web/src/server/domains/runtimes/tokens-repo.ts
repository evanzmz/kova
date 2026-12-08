import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { runtimeMachines, runtimeTokens, workspaces } from "@/db/schema";
import { forgetMachineHeartbeat } from "@/server/infra/realtime";
import type { RuntimeTokenItem } from "@/types/workbench";

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export async function createRuntimeTokenRecord(
  workspaceId: string,
  name?: string
): Promise<{ rawToken: string; token: RuntimeTokenItem }> {
  const [ws] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!ws) {
    throw new Error("Workspace not found");
  }

  const rawToken = `mrt_${randomBytes(20).toString("hex")}`;
  const tokenPrefix = rawToken.slice(0, 12);
  const tokenHash = hashToken(rawToken);
  const id = `rtok-${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const label =
    name?.trim() || `本地桥接凭证 ${now.toLocaleTimeString("zh-CN", { hour12: false })}`;

  await db.insert(runtimeTokens).values({
    id,
    workspaceId,
    name: label,
    tokenPrefix,
    tokenHash,
    createdAt: now,
  });

  return {
    rawToken,
    token: {
      id,
      workspaceId,
      name: label,
      tokenPrefix,
      createdAt: now.toISOString(),
    },
  };
}

export async function authenticateRuntimeToken(
  rawToken: string
): Promise<{ tokenId: string; workspaceId: string } | null> {
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith("mrt_")) return null;
  const hashed = hashToken(trimmed);

  const [row] = await db
    .select()
    .from(runtimeTokens)
    .where(and(eq(runtimeTokens.tokenHash, hashed), isNull(runtimeTokens.revokedAt)))
    .limit(1);
  if (!row) return null;

  await db
    .update(runtimeTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(runtimeTokens.id, row.id));

  return { tokenId: row.id, workspaceId: row.workspaceId };
}

export async function getRuntimeTokenWorkspaceId(tokenId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: runtimeTokens.workspaceId })
    .from(runtimeTokens)
    .where(eq(runtimeTokens.id, tokenId))
    .limit(1);
  return row?.workspaceId ?? null;
}

export async function revokeRuntimeTokenRecord(tokenId: string): Promise<{ workspaceId: string }> {
  const now = new Date();
  const [updated] = await db
    .update(runtimeTokens)
    .set({ revokedAt: now })
    .where(eq(runtimeTokens.id, tokenId))
    .returning();
  if (!updated) {
    throw new Error("Runtime token not found");
  }

  const affectedMachines = await db
    .select({ id: runtimeMachines.id })
    .from(runtimeMachines)
    .where(eq(runtimeMachines.tokenId, tokenId));

  for (const m of affectedMachines) {
    await forgetMachineHeartbeat(m.id);
  }
  if (affectedMachines.length > 0) {
    await db
      .update(runtimeMachines)
      .set({ status: "offline", updatedAt: now })
      .where(
        inArray(
          runtimeMachines.id,
          affectedMachines.map((m) => m.id)
        )
      );
  }

  return { workspaceId: updated.workspaceId };
}
