import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, runtimeMachines, sandboxInstances, sandboxVolumes } from "@/db/schema";

export type SandboxVolumeScope = "user" | "workspace";

export interface SandboxVolumeItem {
  id: string;
  scopeType: SandboxVolumeScope;
  scopeId: string;
  provider: string;
  externalVolumeId: string;
  volumeName: string;
  driver?: string;
  mountPath: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxInstanceItem {
  id: string;
  workspaceId: string;
  userId: string;
  provider: string;
  externalSandboxId: string;
  templateId?: string;
  machineId?: string;
  tokenId?: string;
  userVolumeId?: string;
  workspaceVolumeId?: string;
  status: "starting" | "running" | "paused" | "stopped" | "error";
  lastError?: string;
  lastActiveAt: string;
  createdAt: string;
  updatedAt: string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapVolumeRow(row: typeof sandboxVolumes.$inferSelect): SandboxVolumeItem {
  return {
    id: row.id,
    scopeType: row.scopeType as SandboxVolumeScope,
    scopeId: row.scopeId,
    provider: row.provider,
    externalVolumeId: row.externalVolumeId,
    volumeName: row.volumeName,
    driver: row.driver ?? undefined,
    mountPath: row.mountPath,
    status: row.status,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

function mapInstanceRow(row: typeof sandboxInstances.$inferSelect): SandboxInstanceItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    provider: row.provider,
    externalSandboxId: row.externalSandboxId,
    templateId: row.templateId ?? undefined,
    machineId: row.machineId ?? undefined,
    tokenId: row.tokenId ?? undefined,
    userVolumeId: row.userVolumeId ?? undefined,
    workspaceVolumeId: row.workspaceVolumeId ?? undefined,
    status: row.status as SandboxInstanceItem["status"],
    lastError: row.lastError ?? undefined,
    lastActiveAt: toIso(row.lastActiveAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function findSandboxVolume(
  scopeType: SandboxVolumeScope,
  scopeId: string,
  provider = "podman"
): Promise<SandboxVolumeItem | null> {
  const [row] = await db
    .select()
    .from(sandboxVolumes)
    .where(
      and(
        eq(sandboxVolumes.provider, provider),
        eq(sandboxVolumes.scopeType, scopeType),
        eq(sandboxVolumes.scopeId, scopeId)
      )
    )
    .limit(1);
  return row ? mapVolumeRow(row) : null;
}

export async function upsertSandboxVolume(input: {
  scopeType: SandboxVolumeScope;
  scopeId: string;
  provider: string;
  externalVolumeId: string;
  volumeName: string;
  driver?: string;
  mountPath: string;
  status?: string;
}): Promise<SandboxVolumeItem> {
  const now = new Date();
  const existing = await findSandboxVolume(input.scopeType, input.scopeId, input.provider);
  const id = existing?.id ?? `svol-${randomUUID().slice(0, 10)}`;

  const [saved] = await db
    .insert(sandboxVolumes)
    .values({
      id,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      provider: input.provider,
      externalVolumeId: input.externalVolumeId,
      volumeName: input.volumeName,
      driver: input.driver ?? null,
      mountPath: input.mountPath,
      status: input.status ?? "ready",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [sandboxVolumes.provider, sandboxVolumes.scopeType, sandboxVolumes.scopeId],
      set: {
        externalVolumeId: input.externalVolumeId,
        volumeName: input.volumeName,
        driver: input.driver ?? null,
        mountPath: input.mountPath,
        status: input.status ?? "ready",
        updatedAt: now,
      },
    })
    .returning();

  return mapVolumeRow(saved);
}

export async function findSandboxInstanceByTenant(
  workspaceId: string,
  userId: string,
  provider: string
): Promise<SandboxInstanceItem | null> {
  const [row] = await db
    .select()
    .from(sandboxInstances)
    .where(
      and(
        eq(sandboxInstances.workspaceId, workspaceId),
        eq(sandboxInstances.userId, userId),
        eq(sandboxInstances.provider, provider)
      )
    )
    .limit(1);
  return row ? mapInstanceRow(row) : null;
}

export async function findSandboxInstanceByMachineId(
  machineId: string
): Promise<SandboxInstanceItem | null> {
  const [row] = await db
    .select()
    .from(sandboxInstances)
    .where(eq(sandboxInstances.machineId, machineId))
    .limit(1);
  return row ? mapInstanceRow(row) : null;
}

export async function listActiveSandboxInstances(
  workspaceId?: string
): Promise<SandboxInstanceItem[]> {
  const statusCond = inArray(sandboxInstances.status, ["running", "starting"]);
  const rows = await db
    .select()
    .from(sandboxInstances)
    .where(
      workspaceId ? and(statusCond, eq(sandboxInstances.workspaceId, workspaceId)) : statusCond
    );
  return rows.map(mapInstanceRow);
}

export async function listSandboxInstancesByWorkspace(
  workspaceId: string
): Promise<SandboxInstanceItem[]> {
  const rows = await db
    .select()
    .from(sandboxInstances)
    .where(eq(sandboxInstances.workspaceId, workspaceId));
  return rows.map(mapInstanceRow);
}

export async function listSandboxInstancesByTenantAllProviders(
  workspaceId: string,
  userId: string
): Promise<SandboxInstanceItem[]> {
  const rows = await db
    .select()
    .from(sandboxInstances)
    .where(and(eq(sandboxInstances.workspaceId, workspaceId), eq(sandboxInstances.userId, userId)));
  return rows.map(mapInstanceRow);
}

export async function deleteSandboxInstanceRecord(id: string): Promise<void> {
  await db.delete(sandboxInstances).where(eq(sandboxInstances.id, id));
}

export async function listSandboxInstancesByProvider(
  provider: string
): Promise<SandboxInstanceItem[]> {
  const rows = await db
    .select()
    .from(sandboxInstances)
    .where(eq(sandboxInstances.provider, provider));
  return rows.map(mapInstanceRow);
}

export async function upsertSandboxInstance(input: {
  workspaceId: string;
  userId: string;
  provider: string;
  externalSandboxId: string;
  templateId?: string;
  machineId?: string | null;
  tokenId?: string | null;
  userVolumeId?: string | null;
  workspaceVolumeId?: string | null;
  status: SandboxInstanceItem["status"];
  lastError?: string | null;
}): Promise<SandboxInstanceItem> {
  const now = new Date();
  const existing = await findSandboxInstanceByTenant(
    input.workspaceId,
    input.userId,
    input.provider
  );
  const id = existing?.id ?? `sbx-${randomUUID().slice(0, 10)}`;

  const [saved] = await db
    .insert(sandboxInstances)
    .values({
      id,
      workspaceId: input.workspaceId,
      userId: input.userId,
      provider: input.provider,
      externalSandboxId: input.externalSandboxId,
      templateId: input.templateId ?? null,
      machineId: input.machineId ?? existing?.machineId ?? null,
      tokenId: input.tokenId ?? existing?.tokenId ?? null,
      userVolumeId: input.userVolumeId ?? existing?.userVolumeId ?? null,
      workspaceVolumeId: input.workspaceVolumeId ?? existing?.workspaceVolumeId ?? null,
      status: input.status,
      lastError: input.lastError ?? null,
      lastActiveAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [sandboxInstances.workspaceId, sandboxInstances.userId, sandboxInstances.provider],
      set: {
        externalSandboxId: input.externalSandboxId,
        templateId: input.templateId ?? null,
        machineId: input.machineId !== undefined ? input.machineId : (existing?.machineId ?? null),
        tokenId: input.tokenId !== undefined ? input.tokenId : (existing?.tokenId ?? null),
        userVolumeId:
          input.userVolumeId !== undefined ? input.userVolumeId : (existing?.userVolumeId ?? null),
        workspaceVolumeId:
          input.workspaceVolumeId !== undefined
            ? input.workspaceVolumeId
            : (existing?.workspaceVolumeId ?? null),
        status: input.status,
        lastError: input.lastError ?? null,
        lastActiveAt: now,
        updatedAt: now,
      },
    })
    .returning();

  return mapInstanceRow(saved);
}

export async function updateSandboxInstanceStatus(
  id: string,
  status: SandboxInstanceItem["status"],
  lastError?: string | null
): Promise<SandboxInstanceItem | null> {
  const now = new Date();
  const [updated] = await db
    .update(sandboxInstances)
    .set({
      status,
      lastError: lastError ?? null,
      updatedAt: now,
      ...(status === "running" ? { lastActiveAt: now } : {}),
    })
    .where(eq(sandboxInstances.id, id))
    .returning();
  return updated ? mapInstanceRow(updated) : null;
}

export async function touchSandboxInstanceActivityByMachine(machineId: string): Promise<void> {
  const now = new Date();
  await db
    .update(sandboxInstances)
    .set({ lastActiveAt: now, updatedAt: now })
    .where(eq(sandboxInstances.machineId, machineId));
}

export async function hasActiveRunsForMachine(machineId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.machineId, machineId),
        inArray(agentRuns.status, ["queued", "claimed", "running"])
      )
    )
    .limit(1);
  return Boolean(row);
}

export async function markSandboxMachineOffline(machineId: string): Promise<void> {
  await db
    .update(runtimeMachines)
    .set({ status: "offline", updatedAt: new Date() })
    .where(eq(runtimeMachines.id, machineId));
}
