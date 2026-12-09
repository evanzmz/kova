import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  agentRuntimes,
  runtimeMachines,
  runtimeTokens,
  sandboxInstances,
  users,
  workspaces,
} from "@/db/schema";
import { rethrowRuntimeSchemaMismatch } from "@/server/domains/runtimes/schema-guard";
import {
  forgetMachineHeartbeat,
  getMachineHeartbeats,
  publishWorkbenchEvent,
  touchMachineHeartbeat,
} from "@/server/infra/realtime";
import {
  getLocalCliDisplayName,
  hasWorkspacePermission,
  isLocalCliProvider,
  isRuntimeReasoningEffort,
  type RuntimeModelOption,
  type RuntimeReasoningOptions,
  type LocalCliProvider,
  type RuntimeVisibility,
  type WorkspaceRole,
} from "@kova/protocol";
import { resolveActiveSandboxDriver, resolveSandboxIdleTimeoutSeconds } from "@kova/sandbox";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type {
  AgentRuntimeItem,
  RuntimeMachineItem,
  RuntimeMachineKind,
  RuntimeProvider,
  RuntimeStatus,
  RuntimeTokenItem,
  SandboxLifecycleState,
} from "@/types/workbench";

export interface ProbedCliPayload {
  provider: LocalCliProvider;
  displayName?: string;
  binaryPath: string;
  version?: string;
  defaultModel?: string;
  models?: RuntimeModelOption[];
  sessionReasoning?: RuntimeReasoningOptions | null;
}

function normalizeRuntimeReasoning(input: unknown): RuntimeReasoningOptions | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const option = input as RuntimeReasoningOptions;
  const reasoningEfforts = Array.isArray(option.reasoningEfforts)
    ? [...new Set<string>(option.reasoningEfforts.slice(0, 20).filter(isRuntimeReasoningEffort))]
    : undefined;
  if (!reasoningEfforts?.length) return null;
  const automaticReasoningEffort =
    isRuntimeReasoningEffort(option.automaticReasoningEffort) &&
    reasoningEfforts.includes(option.automaticReasoningEffort)
      ? option.automaticReasoningEffort
      : undefined;
  return { reasoningEfforts, automaticReasoningEffort };
}

function normalizeRuntimeModels(models: unknown): RuntimeModelOption[] | undefined {
  if (!Array.isArray(models)) return undefined;
  const unique = new Map<string, RuntimeModelOption>();
  for (const model of models.slice(0, 100)) {
    const id = typeof model?.id === "string" ? model.id.trim() : "";
    if (!id || id.length > 200) continue;
    const name = typeof model.name === "string" ? model.name.trim().slice(0, 200) : "";
    const resolvedModel =
      typeof model.resolvedModel === "string" ? model.resolvedModel.trim().slice(0, 200) : "";
    unique.set(id, {
      id,
      name: name || id,
      resolvedModel: resolvedModel || undefined,
      ...(normalizeRuntimeReasoning(model) ??
        (Array.isArray(model.reasoningEfforts) ? { reasoningEfforts: [] } : {})),
    });
  }
  return [...unique.values()];
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function makeCanonicalSandboxMachineId(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): string {
  const cleanWs = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(-16);
  const cleanUser = userId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(-16);
  return `machine-sbx-${cleanWs}-${cleanUser}`;
}

export async function listAllRuntimeMachinesAndTokens(options?: {
  userId?: string;
  workspaceIds?: string[];
  rolesByWorkspace?: Record<string, WorkspaceRole>;
}): Promise<{
  machines: RuntimeMachineItem[];
  tokens: RuntimeTokenItem[];
}> {
  const activeDriver = resolveActiveSandboxDriver();
  const idleTtlSeconds = resolveSandboxIdleTimeoutSeconds();
  const userId = options?.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const wsFilter = options?.workspaceIds;
  const rolesByWorkspace = options?.rolesByWorkspace;
  if (wsFilter && wsFilter.length === 0) {
    return { machines: [], tokens: [] };
  }

  const adminManageSandboxWsIds = rolesByWorkspace
    ? Object.entries(rolesByWorkspace)
        .filter(
          ([wsId, role]) =>
            hasWorkspacePermission(role, "sandbox:manage_any") &&
            (!wsFilter || wsFilter.includes(wsId))
        )
        .map(([wsId]) => wsId)
    : [];

  const [wsRows, machineRows, runtimeRows, tokenRows, sandboxRows, peerSandboxRows] =
    await Promise.all([
      wsFilter
        ? db
            .select({ id: workspaces.id, createdAt: workspaces.createdAt })
            .from(workspaces)
            .where(inArray(workspaces.id, wsFilter))
        : db.select({ id: workspaces.id, createdAt: workspaces.createdAt }).from(workspaces),
      wsFilter
        ? db
            .select()
            .from(runtimeMachines)
            .where(inArray(runtimeMachines.workspaceId, wsFilter))
            .orderBy(asc(runtimeMachines.kind), desc(runtimeMachines.updatedAt))
        : db
            .select()
            .from(runtimeMachines)
            .orderBy(asc(runtimeMachines.kind), desc(runtimeMachines.updatedAt)),
      wsFilter
        ? db
            .select()
            .from(agentRuntimes)
            .where(inArray(agentRuntimes.workspaceId, wsFilter))
            .orderBy(asc(agentRuntimes.provider))
        : db.select().from(agentRuntimes).orderBy(asc(agentRuntimes.provider)),
      wsFilter
        ? db
            .select()
            .from(runtimeTokens)
            .where(
              and(isNull(runtimeTokens.revokedAt), inArray(runtimeTokens.workspaceId, wsFilter))
            )
            .orderBy(desc(runtimeTokens.createdAt))
        : db
            .select()
            .from(runtimeTokens)
            .where(isNull(runtimeTokens.revokedAt))
            .orderBy(desc(runtimeTokens.createdAt)),
      wsFilter
        ? db
            .select()
            .from(sandboxInstances)
            .where(
              and(
                eq(sandboxInstances.provider, activeDriver),
                eq(sandboxInstances.userId, userId),
                inArray(sandboxInstances.workspaceId, wsFilter)
              )
            )
        : db
            .select()
            .from(sandboxInstances)
            .where(
              and(eq(sandboxInstances.provider, activeDriver), eq(sandboxInstances.userId, userId))
            ),
      adminManageSandboxWsIds.length > 0
        ? db
            .select({
              sandbox: sandboxInstances,
              ownerName: users.name,
            })
            .from(sandboxInstances)
            .leftJoin(users, eq(sandboxInstances.userId, users.id))
            .where(
              and(
                eq(sandboxInstances.provider, activeDriver),
                inArray(sandboxInstances.workspaceId, adminManageSandboxWsIds),
                ne(sandboxInstances.userId, userId),
                inArray(sandboxInstances.status, ["starting", "running", "error"])
              )
            )
        : Promise.resolve([]),
    ]);

  const allMachineIds = Array.from(
    new Set([
      ...machineRows.filter((m) => m.kind !== "cloud").map((m) => m.id),
      ...wsRows.map((ws) => makeCanonicalSandboxMachineId(ws.id, userId)),
      ...peerSandboxRows.map(
        (row) =>
          row.sandbox.machineId ||
          makeCanonicalSandboxMachineId(row.sandbox.workspaceId, row.sandbox.userId)
      ),
    ])
  );
  const heartbeats = await getMachineHeartbeats(allMachineIds);

  const runtimesByMachine = new Map<string, AgentRuntimeItem[]>();
  for (const rt of runtimeRows) {
    const list = runtimesByMachine.get(rt.machineId) ?? [];
    list.push({
      id: rt.id,
      machineId: rt.machineId,
      workspaceId: rt.workspaceId,
      provider: rt.provider as RuntimeProvider,
      displayName: rt.displayName,
      binaryPath: rt.binaryPath ?? undefined,
      version: rt.version ?? undefined,
      defaultModel: rt.defaultModel ?? undefined,
      models: rt.models ?? undefined,
      sessionReasoning: rt.sessionReasoning ?? undefined,
      status: rt.status as RuntimeStatus,
      createdAt: toIso(rt.createdAt),
      updatedAt: toIso(rt.updatedAt),
    });
    runtimesByMachine.set(rt.machineId, list);
  }

  const machineRowById = new Map(machineRows.map((row) => [row.id, row]));
  const sandboxByWorkspace = new Map(sandboxRows.map((s) => [s.workspaceId, s]));
  const wsCreatedAtById = new Map(wsRows.map((w) => [w.id, w.createdAt]));

  const buildCloudSandboxMachine = (params: {
    workspaceId: string;
    ownerUserId: string;
    ownerName?: string;
    sandbox?: typeof sandboxInstances.$inferSelect;
    fallbackCreatedAt: Date | string;
  }): RuntimeMachineItem => {
    const machineId =
      params.sandbox?.machineId ||
      makeCanonicalSandboxMachineId(params.workspaceId, params.ownerUserId);
    const dbMachine = machineRowById.get(machineId);
    const hb = heartbeats.get(machineId);

    let sandboxState: SandboxLifecycleState = "standby";
    if (params.sandbox?.status === "starting") {
      sandboxState = "starting";
    } else if (params.sandbox?.status === "error") {
      sandboxState = "error";
    } else if (params.sandbox?.status === "paused") {
      sandboxState = "paused";
    } else if (hb?.alive || params.sandbox?.status === "running") {
      sandboxState = "running";
    }

    const liveStatus: RuntimeStatus = sandboxState === "running" ? "online" : "offline";
    const probedRuntimes = runtimesByMachine.get(machineId) ?? [];
    const primaryPi = probedRuntimes.find((r) => r.provider === "pi") ?? probedRuntimes[0];
    const nowIso = toIso(params.fallbackCreatedAt);

    const canonicalRuntime: AgentRuntimeItem = {
      id: primaryPi?.id ?? `rt-${machineId}-pi`,
      machineId,
      workspaceId: params.workspaceId,
      provider: "cloud-harness",
      displayName: "云端 Harness",
      binaryPath: primaryPi?.binaryPath,
      version: primaryPi?.version,
      defaultModel: primaryPi?.defaultModel,
      status: liveStatus,
      createdAt: primaryPi?.createdAt ?? nowIso,
      updatedAt: primaryPi?.updatedAt ?? nowIso,
    };

    return {
      id: machineId,
      workspaceId: params.workspaceId,
      tokenId: dbMachine?.tokenId ?? params.sandbox?.tokenId ?? undefined,
      ownerUserId: params.ownerUserId,
      ownerName: params.ownerName,
      visibility: "private",
      kind: "cloud-sandbox",
      name: "云端 Harness",
      hostname: dbMachine?.hostname ?? params.sandbox?.externalSandboxId ?? undefined,
      os: dbMachine?.os ?? "linux",
      arch: dbMachine?.arch ?? undefined,
      cwd: dbMachine?.cwd ?? "/work",
      cliVersion: dbMachine?.cliVersion ?? undefined,
      status: liveStatus,
      runningCount: hb?.runningCount ?? 0,
      lastSeenAt:
        hb?.updatedAt ?? (dbMachine?.lastSeenAt ? toIso(dbMachine.lastSeenAt) : undefined),
      createdAt: dbMachine ? toIso(dbMachine.createdAt) : nowIso,
      updatedAt: params.sandbox
        ? toIso(params.sandbox.updatedAt)
        : dbMachine
          ? toIso(dbMachine.updatedAt)
          : nowIso,
      runtimes: [canonicalRuntime],
      sandboxState,
      sandboxDriver: activeDriver,
      idleTtlSeconds,
      lastActiveAt: params.sandbox ? toIso(params.sandbox.lastActiveAt) : undefined,
      sandboxError: params.sandbox?.lastError ?? undefined,
    };
  };

  const machines: RuntimeMachineItem[] = [];

  // 1. Canonical per-user Cloud Harness entry for each workspace (isolated by `(workspaceId, userId)`)
  for (const ws of wsRows) {
    machines.push(
      buildCloudSandboxMachine({
        workspaceId: ws.id,
        ownerUserId: userId,
        sandbox: sandboxByWorkspace.get(ws.id),
        fallbackCreatedAt: ws.createdAt,
      })
    );
  }

  // 1b. Admin/Owner visibility into other workspace members' active Cloud Harness sandboxes
  for (const row of peerSandboxRows) {
    machines.push(
      buildCloudSandboxMachine({
        workspaceId: row.sandbox.workspaceId,
        ownerUserId: row.sandbox.userId,
        ownerName: row.ownerName ?? row.sandbox.userId,
        sandbox: row.sandbox,
        fallbackCreatedAt: wsCreatedAtById.get(row.sandbox.workspaceId) ?? row.sandbox.createdAt,
      })
    );
  }

  // 2. Local bridged machines (@kova/runtime on user laptops/dev boxes)
  for (const row of machineRows) {
    if (row.kind !== "local") continue;
    const visibility: RuntimeVisibility = row.visibility === "shared" ? "shared" : "private";
    const ownerUserId = row.ownerUserId ?? undefined;
    if (visibility !== "shared" && ownerUserId && ownerUserId !== userId) {
      continue;
    }

    const hb = heartbeats.get(row.id);
    const liveStatus: RuntimeStatus = hb?.alive ? "online" : "offline";
    const childRuntimes = (runtimesByMachine.get(row.id) ?? []).map((rt) => ({
      ...rt,
      status: liveStatus,
    }));

    machines.push({
      id: row.id,
      workspaceId: row.workspaceId,
      tokenId: row.tokenId ?? undefined,
      ownerUserId,
      visibility,
      kind: "local",
      name: row.name,
      hostname: row.hostname ?? undefined,
      os: row.os ?? undefined,
      arch: row.arch ?? undefined,
      cwd: row.cwd ?? undefined,
      cliVersion: row.cliVersion ?? undefined,
      status: liveStatus,
      runningCount: hb?.runningCount ?? 0,
      lastSeenAt: hb?.updatedAt ?? (row.lastSeenAt ? toIso(row.lastSeenAt) : undefined),
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
      runtimes: childRuntimes,
    });
  }

  // Hide auto-managed Cloud Harness internal tokens from the user's manual local-bridge token table
  const sandboxTokenIds = new Set(sandboxRows.map((s) => s.tokenId).filter(Boolean));
  const tokens: RuntimeTokenItem[] = tokenRows
    .filter((t) => {
      if (sandboxTokenIds.has(t.id) || t.name === "云端 Harness") return false;
      const role = rolesByWorkspace?.[t.workspaceId];
      if (role === "owner" || role === "admin") return true;
      return !t.ownerUserId || t.ownerUserId === userId;
    })
    .map((t) => ({
      id: t.id,
      workspaceId: t.workspaceId,
      ownerUserId: t.ownerUserId ?? undefined,
      name: t.name,
      tokenPrefix: t.tokenPrefix,
      lastUsedAt: t.lastUsedAt ? toIso(t.lastUsedAt) : undefined,
      revokedAt: t.revokedAt ? toIso(t.revokedAt) : undefined,
      createdAt: toIso(t.createdAt),
    }));

  return { machines, tokens };
}

export async function getRuntimeMachineWorkspaceId(machineId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: runtimeMachines.workspaceId })
    .from(runtimeMachines)
    .where(eq(runtimeMachines.id, machineId))
    .limit(1);
  return row?.workspaceId ?? null;
}

export async function getRuntimeMachineMeta(machineId: string): Promise<{
  id: string;
  workspaceId: string;
  kind: string;
  ownerUserId: string | null;
  visibility: RuntimeVisibility;
} | null> {
  const [row] = await db
    .select({
      id: runtimeMachines.id,
      workspaceId: runtimeMachines.workspaceId,
      kind: runtimeMachines.kind,
      ownerUserId: runtimeMachines.ownerUserId,
      visibility: runtimeMachines.visibility,
    })
    .from(runtimeMachines)
    .where(eq(runtimeMachines.id, machineId))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    kind: row.kind,
    ownerUserId: row.ownerUserId ?? null,
    visibility: row.visibility === "shared" ? "shared" : "private",
  };
}

export async function updateRuntimeMachineVisibility(
  machineId: string,
  visibility: RuntimeVisibility
): Promise<{ workspaceId: string; ownerUserId?: string; visibility: RuntimeVisibility }> {
  const [updated] = await db
    .update(runtimeMachines)
    .set({ visibility, updatedAt: new Date() })
    .where(eq(runtimeMachines.id, machineId))
    .returning();
  if (!updated) {
    throw new Error("Runtime machine not found");
  }
  return {
    workspaceId: updated.workspaceId,
    ownerUserId: updated.ownerUserId ?? undefined,
    visibility: updated.visibility === "shared" ? "shared" : "private",
  };
}

export async function deleteRuntimeMachineRecord(
  machineId: string
): Promise<{ workspaceId: string; ownerUserId?: string; visibility: RuntimeVisibility }> {
  const [existing] = await db
    .select()
    .from(runtimeMachines)
    .where(eq(runtimeMachines.id, machineId))
    .limit(1);
  if (!existing) {
    throw new Error("Runtime machine not found");
  }
  if (existing.kind === "cloud" || existing.kind === "cloud-sandbox") {
    throw new Error("云端 Harness 沙箱由系统托管，请使用「释放沙箱」而非删除");
  }

  await forgetMachineHeartbeat(machineId);
  await db.delete(runtimeMachines).where(eq(runtimeMachines.id, machineId));
  return {
    workspaceId: existing.workspaceId,
    ownerUserId: existing.ownerUserId ?? undefined,
    visibility: existing.visibility === "shared" ? "shared" : "private",
  };
}

export async function registerDaemonMachine(input: {
  workspaceId: string;
  tokenId: string;
  ownerUserId?: string;
  machineId?: string;
  kind?: "local" | "cloud-sandbox";
  sandboxId?: string;
  name?: string;
  hostname: string;
  os: string;
  arch: string;
  cwd: string;
  cliVersion: string;
  clis: ProbedCliPayload[];
}): Promise<{ machineId: string; runtimes: AgentRuntimeItem[] }> {
  const now = new Date();
  const machineKind = input.kind === "cloud-sandbox" ? "cloud-sandbox" : "local";
  const safeHostSlug = input.hostname
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const machineId =
    input.machineId?.trim() ||
    `machine-${input.workspaceId.slice(-6)}-${safeHostSlug || randomUUID().slice(0, 6)}`;
  const displayName =
    input.name?.trim() ||
    input.hostname ||
    (machineKind === "cloud-sandbox" ? "CubeSandbox" : "Local Machine");

  await db
    .insert(runtimeMachines)
    .values({
      id: machineId,
      workspaceId: input.workspaceId,
      tokenId: input.tokenId,
      ownerUserId: input.ownerUserId ?? null,
      visibility: "private",
      kind: machineKind,
      name: displayName,
      hostname: input.hostname,
      os: input.os,
      arch: input.arch,
      cwd: input.cwd,
      cliVersion: input.cliVersion,
      status: "online",
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: runtimeMachines.id,
      set: {
        tokenId: input.tokenId,
        ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
        kind: machineKind,
        name: displayName,
        hostname: input.hostname,
        os: input.os,
        arch: input.arch,
        cwd: input.cwd,
        cliVersion: input.cliVersion,
        status: "online",
        lastSeenAt: now,
        updatedAt: now,
      },
    });

  if (machineKind === "cloud-sandbox") {
    if (input.sandboxId) {
      await db
        .update(sandboxInstances)
        .set({
          machineId,
          status: "running",
          lastError: null,
          lastActiveAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(sandboxInstances.workspaceId, input.workspaceId),
            eq(sandboxInstances.externalSandboxId, input.sandboxId)
          )
        );
    } else {
      await db
        .update(sandboxInstances)
        .set({
          machineId,
          status: "running",
          lastError: null,
          lastActiveAt: now,
          updatedAt: now,
        })
        .where(eq(sandboxInstances.tokenId, input.tokenId));
    }
  }

  const filteredClis = input.clis.filter((c) => isLocalCliProvider(c.provider));
  const registeredRuntimes: AgentRuntimeItem[] = [];

  for (const cli of filteredClis) {
    const runtimeId = `rt-${machineId}-${cli.provider}`;
    const label = cli.displayName?.trim() || getLocalCliDisplayName(cli.provider);
    // `models` / `sessionReasoning` are one probed snapshot: when a probe omits the catalog it
    // means "not reported this round", so keep the previous snapshot instead of half-clearing the
    // row. `defaultModel` mirrors the CLI's own default (argv/env) and is always refreshed.
    const reportedModels = normalizeRuntimeModels(cli.models);
    const capabilitySnapshot =
      reportedModels === undefined
        ? undefined
        : {
            models: reportedModels,
            sessionReasoning: normalizeRuntimeReasoning(cli.sessionReasoning),
          };

    const [storedRuntime] = await db
      .insert(agentRuntimes)
      .values({
        id: runtimeId,
        machineId,
        workspaceId: input.workspaceId,
        provider: cli.provider,
        displayName: label,
        binaryPath: cli.binaryPath,
        version: cli.version ?? null,
        defaultModel: cli.defaultModel ?? null,
        ...(capabilitySnapshot ?? {}),
        status: "online",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: agentRuntimes.id,
        set: {
          displayName: label,
          binaryPath: cli.binaryPath,
          version: cli.version ?? null,
          defaultModel: cli.defaultModel ?? null,
          ...(capabilitySnapshot ?? {}),
          status: "online",
          updatedAt: now,
        },
      })
      .returning({
        models: agentRuntimes.models,
        sessionReasoning: agentRuntimes.sessionReasoning,
      })
      .then(
        (rows) => rows,
        (error) => rethrowRuntimeSchemaMismatch(error)
      );

    registeredRuntimes.push({
      id: runtimeId,
      machineId,
      workspaceId: input.workspaceId,
      provider: cli.provider,
      displayName: label,
      binaryPath: cli.binaryPath,
      version: cli.version,
      defaultModel: cli.defaultModel,
      models: storedRuntime?.models ?? undefined,
      sessionReasoning: storedRuntime?.sessionReasoning ?? undefined,
      status: "online",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  }

  const keepProviders = new Set<string>(filteredClis.map((c) => c.provider));
  const existingRuntimes = await db
    .select()
    .from(agentRuntimes)
    .where(eq(agentRuntimes.machineId, machineId));
  for (const existing of existingRuntimes) {
    if (!keepProviders.has(existing.provider)) {
      await db.delete(agentRuntimes).where(eq(agentRuntimes.id, existing.id));
    }
  }

  const [machineMeta] = await db
    .select({ ownerUserId: runtimeMachines.ownerUserId, visibility: runtimeMachines.visibility })
    .from(runtimeMachines)
    .where(eq(runtimeMachines.id, machineId))
    .limit(1);

  await touchMachineHeartbeat(machineId, 0);
  await publishWorkbenchEvent({
    type: "runtimes_changed",
    workspaceId: input.workspaceId,
    machineId,
    userId:
      machineKind === "cloud-sandbox" || machineMeta?.visibility !== "shared"
        ? (machineMeta?.ownerUserId ?? input.ownerUserId)
        : undefined,
    isCloudSandbox: machineKind === "cloud-sandbox",
  });

  return { machineId, runtimes: registeredRuntimes };
}

export async function recordDaemonHeartbeat(
  machineId: string,
  workspaceId: string,
  runningCount: number,
  activeRunIds?: string[]
): Promise<boolean> {
  const [existing] = await db
    .select({
      id: runtimeMachines.id,
      kind: runtimeMachines.kind,
      ownerUserId: runtimeMachines.ownerUserId,
      visibility: runtimeMachines.visibility,
      status: runtimeMachines.status,
      lastSeenAt: runtimeMachines.lastSeenAt,
    })
    .from(runtimeMachines)
    .where(and(eq(runtimeMachines.id, machineId), eq(runtimeMachines.workspaceId, workspaceId)))
    .limit(1);

  if (!existing) return false;

  const prevHb = (await getMachineHeartbeats([machineId])).get(machineId);
  await touchMachineHeartbeat(machineId, runningCount, activeRunIds);

  const shouldWriteDb =
    existing.status !== "online" ||
    !existing.lastSeenAt ||
    Date.now() - existing.lastSeenAt.getTime() > 60_000;

  if (shouldWriteDb) {
    await db
      .update(runtimeMachines)
      .set({ status: "online", lastSeenAt: new Date(), updatedAt: new Date() })
      .where(eq(runtimeMachines.id, machineId));
  }

  if (!prevHb?.alive || prevHb.runningCount !== runningCount) {
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId,
      machineId,
      userId:
        existing.kind === "cloud-sandbox" || existing.visibility !== "shared"
          ? (existing.ownerUserId ?? undefined)
          : undefined,
      isCloudSandbox: existing.kind === "cloud-sandbox",
    });
  }

  return true;
}

export async function getAgentRuntimeWithMachine(runtimeId: string): Promise<{
  runtime: AgentRuntimeItem;
  machine: RuntimeMachineItem;
} | null> {
  const [rt] = await db
    .select()
    .from(agentRuntimes)
    .where(eq(agentRuntimes.id, runtimeId))
    .limit(1);
  if (!rt) return null;

  const [m] = await db
    .select()
    .from(runtimeMachines)
    .where(eq(runtimeMachines.id, rt.machineId))
    .limit(1);
  if (!m) return null;

  const hb = (await getMachineHeartbeats([m.id])).get(m.id);
  const liveStatus: RuntimeStatus = hb?.alive ? "online" : "offline";

  const runtimeItem: AgentRuntimeItem = {
    id: rt.id,
    machineId: rt.machineId,
    workspaceId: rt.workspaceId,
    provider: rt.provider as RuntimeProvider,
    displayName: rt.displayName,
    binaryPath: rt.binaryPath ?? undefined,
    version: rt.version ?? undefined,
    defaultModel: rt.defaultModel ?? undefined,
    models: rt.models ?? undefined,
    sessionReasoning: rt.sessionReasoning ?? undefined,
    status: liveStatus,
    createdAt: toIso(rt.createdAt),
    updatedAt: toIso(rt.updatedAt),
  };

  const machineItem: RuntimeMachineItem = {
    id: m.id,
    workspaceId: m.workspaceId,
    tokenId: m.tokenId ?? undefined,
    ownerUserId: m.ownerUserId ?? undefined,
    visibility: m.visibility === "shared" ? "shared" : "private",
    kind: m.kind as RuntimeMachineKind,
    name: m.name,
    hostname: m.hostname ?? undefined,
    os: m.os ?? undefined,
    arch: m.arch ?? undefined,
    cwd: m.cwd ?? undefined,
    cliVersion: m.cliVersion ?? undefined,
    status: liveStatus,
    runningCount: hb?.runningCount ?? 0,
    lastSeenAt: hb?.updatedAt ?? (m.lastSeenAt ? toIso(m.lastSeenAt) : undefined),
    createdAt: toIso(m.createdAt),
    updatedAt: toIso(m.updatedAt),
    runtimes: [runtimeItem],
  };

  return { runtime: runtimeItem, machine: machineItem };
}
