import { randomUUID } from "node:crypto";
import { createRedisSubscriber, getRedis } from "@/server/infra/redis";
import type {
  DaemonDirectoryBrowseResponse,
  ExecutionModelOverride,
  ThinkingLevel,
} from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type {
  ActiveRunSnapshot,
  DaemonStreamEvent,
  WorkbenchRealtimeEvent,
} from "@/types/realtime";

export const WORKBENCH_EVENTS_CHANNEL = "kova:events";
const RUN_LOCK_PREFIX = "kova:run-lock:";
const ACTIVE_RUNS_HASH = "kova:active-runs";
const ABORT_CHANNEL_PREFIX = "kova:abort:";
const RUNTIME_HB_PREFIX = "kova:runtime:hb:";
const DAEMON_CHANNEL_PREFIX = "kova:daemon:";
const DAEMON_FS_RES_CHANNEL_PREFIX = "kova:daemon-fs-res:";
const ROOM_QUEUE_PREFIX = "kova:room-queue:";
const RUN_LOCK_TTL_SECONDS = 300;
const RUNTIME_HB_TTL_SECONDS = 45;
const ROOM_QUEUE_TTL_SECONDS = 600;
const ROOM_QUEUE_MAX_LENGTH = 10;

// ---------------------------------------------------------------------------
// Scope Key Builders
// ---------------------------------------------------------------------------

export function makeRoomScopeKey(roomId: string): string {
  return `room:${roomId}`;
}

export function makeRoomThreadScopeKey(threadId: string): string {
  return `room-thread:${threadId}`;
}

export function makeRoomTeamTaskScopeKey(taskId: string): string {
  return `room-team-task:${taskId}`;
}

export function makeTaskSessionScopeKey(sessionId: string): string {
  return `task-session:${sessionId}`;
}

export function makeSecretaryScopeKey(workspaceId: string, userId = DEFAULT_LOCAL_USER_ID): string {
  return `secretary:${workspaceId}:${userId}`;
}

export function makeAgentChatScopeKey(
  workspaceId: string,
  userId: string,
  targetKey: string
): string {
  return `agent-chat:${workspaceId}:${userId}:${targetKey}`;
}

// ---------------------------------------------------------------------------
// Global Workbench Event Bus (Pub/Sub)
// ---------------------------------------------------------------------------

export async function publishWorkbenchEvent(event: WorkbenchRealtimeEvent): Promise<void> {
  try {
    await getRedis().publish(WORKBENCH_EVENTS_CHANNEL, JSON.stringify(event));
  } catch (error) {
    console.error("[redis] publishWorkbenchEvent failed:", error);
  }
}

// ---------------------------------------------------------------------------
// Distributed Agent Run Locks, Snapshots & Abort Signals
// ---------------------------------------------------------------------------

export async function acquireAgentRunLock(
  scopeKey: string,
  runId: string,
  snapshot: ActiveRunSnapshot
): Promise<boolean> {
  const client = getRedis();
  const acquired = await client.set(
    `${RUN_LOCK_PREFIX}${scopeKey}`,
    runId,
    "EX",
    RUN_LOCK_TTL_SECONDS,
    "NX"
  );
  if (acquired !== "OK") {
    return false;
  }
  await client.hset(ACTIVE_RUNS_HASH, scopeKey, JSON.stringify(snapshot));
  return true;
}

export async function updateAgentRunSnapshot(
  scopeKey: string,
  snapshot: ActiveRunSnapshot
): Promise<void> {
  try {
    await getRedis().hset(ACTIVE_RUNS_HASH, scopeKey, JSON.stringify(snapshot));
  } catch {
    // Non-fatal metadata update
  }
}

export async function releaseAgentRunLock(scopeKey: string, runId?: string): Promise<void> {
  const client = getRedis();
  const lockKey = `${RUN_LOCK_PREFIX}${scopeKey}`;
  try {
    if (!runId) {
      await client.del(lockKey);
    } else {
      const current = await client.get(lockKey);
      if (current === runId) {
        await client.del(lockKey);
      }
    }
    await client.hdel(ACTIVE_RUNS_HASH, scopeKey);
  } catch (error) {
    console.error("[redis] releaseAgentRunLock failed:", error);
  }
}

export async function getActiveAgentRuns(): Promise<ActiveRunSnapshot[]> {
  try {
    const client = getRedis();
    const entries = await client.hgetall(ACTIVE_RUNS_HASH);
    const active: ActiveRunSnapshot[] = [];

    for (const [scopeKey, raw] of Object.entries(entries)) {
      const lockExists = await client.exists(`${RUN_LOCK_PREFIX}${scopeKey}`);
      if (!lockExists) {
        await client.hdel(ACTIVE_RUNS_HASH, scopeKey);
        continue;
      }
      try {
        active.push(JSON.parse(raw) as ActiveRunSnapshot);
      } catch {
        // Ignore malformed snapshot
      }
    }
    return active;
  } catch {
    return [];
  }
}

export async function publishAbortSignal(scopeKey: string): Promise<void> {
  await getRedis().publish(`${ABORT_CHANNEL_PREFIX}${scopeKey}`, "abort");
}

export async function subscribeAbortSignal(
  scopeKey: string,
  onAbort: () => void
): Promise<() => Promise<void>> {
  const subscriber = createRedisSubscriber();
  const channel = `${ABORT_CHANNEL_PREFIX}${scopeKey}`;

  subscriber.on("message", (receivedChannel) => {
    if (receivedChannel === channel) {
      onAbort();
    }
  });

  await subscriber.subscribe(channel);

  return async () => {
    try {
      await subscriber.unsubscribe(channel);
    } catch {
      // Ignore cleanup errors
    } finally {
      subscriber.disconnect();
    }
  };
}

// ---------------------------------------------------------------------------
// Runtime Machine Heartbeats & Daemon Wakeup Channel
// ---------------------------------------------------------------------------

export interface MachineHeartbeatState {
  alive: boolean;
  runningCount: number;
  activeRunIds?: string[];
  updatedAt?: string;
}

export async function touchMachineHeartbeat(
  machineId: string,
  runningCount: number,
  activeRunIds?: string[]
): Promise<void> {
  const payload = JSON.stringify({
    runningCount: Math.max(0, Math.floor(runningCount)),
    ...(Array.isArray(activeRunIds) ? { activeRunIds } : {}),
    updatedAt: new Date().toISOString(),
  });
  await getRedis().set(`${RUNTIME_HB_PREFIX}${machineId}`, payload, "EX", RUNTIME_HB_TTL_SECONDS);
}

export async function forgetMachineHeartbeat(machineId: string): Promise<void> {
  try {
    await getRedis().del(`${RUNTIME_HB_PREFIX}${machineId}`);
  } catch {
    // Best-effort cleanup
  }
}

export async function getMachineHeartbeats(
  machineIds: string[]
): Promise<Map<string, MachineHeartbeatState>> {
  const result = new Map<string, MachineHeartbeatState>();
  if (machineIds.length === 0) return result;

  try {
    const keys = machineIds.map((id) => `${RUNTIME_HB_PREFIX}${id}`);
    const values = await getRedis().mget(...keys);
    machineIds.forEach((id, idx) => {
      const raw = values[idx];
      if (!raw) {
        result.set(id, { alive: false, runningCount: 0 });
        return;
      }
      try {
        const parsed = JSON.parse(raw) as {
          runningCount?: number;
          activeRunIds?: string[];
          updatedAt?: string;
        };
        result.set(id, {
          alive: true,
          runningCount: parsed.runningCount ?? 0,
          activeRunIds: Array.isArray(parsed.activeRunIds) ? parsed.activeRunIds : undefined,
          updatedAt: parsed.updatedAt,
        });
      } catch {
        result.set(id, { alive: true, runningCount: 0 });
      }
    });
  } catch {
    for (const id of machineIds) {
      result.set(id, { alive: false, runningCount: 0 });
    }
  }
  return result;
}

export async function publishDaemonEvent(
  machineId: string,
  event: DaemonStreamEvent
): Promise<void> {
  try {
    await getRedis().publish(`${DAEMON_CHANNEL_PREFIX}${machineId}`, JSON.stringify(event));
  } catch (error) {
    console.error("[redis] publishDaemonEvent failed:", error);
  }
}

export async function subscribeDaemonEvents(
  machineId: string,
  onEvent: (event: DaemonStreamEvent) => void
): Promise<() => Promise<void>> {
  const subscriber = createRedisSubscriber();
  const channel = `${DAEMON_CHANNEL_PREFIX}${machineId}`;

  subscriber.on("message", (receivedChannel, raw) => {
    if (receivedChannel !== channel) return;
    try {
      onEvent(JSON.parse(raw) as DaemonStreamEvent);
    } catch {
      // Ignore malformed daemon event
    }
  });

  subscriber.on("error", () => {
    // Prevent unhandled ioredis reconnect crash
  });

  await subscriber.subscribe(channel);

  return async () => {
    try {
      await subscriber.unsubscribe(channel);
    } catch {
      // Ignore cleanup errors
    } finally {
      subscriber.disconnect();
    }
  };
}

export async function publishDaemonFsResult(
  requestId: string,
  result: DaemonDirectoryBrowseResponse
): Promise<void> {
  await getRedis().publish(`${DAEMON_FS_RES_CHANNEL_PREFIX}${requestId}`, JSON.stringify(result));
}

export async function requestDaemonDirectoryBrowse(
  machineId: string,
  payload: {
    path?: string;
    action?: "list" | "mkdir";
    folderName?: string;
  },
  timeoutMs = 3500
): Promise<DaemonDirectoryBrowseResponse> {
  const requestId = randomUUID();
  const channel = `${DAEMON_FS_RES_CHANNEL_PREFIX}${requestId}`;
  const subscriber = createRedisSubscriber();

  return new Promise<DaemonDirectoryBrowseResponse>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = async (): Promise<void> => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      try {
        await subscriber.unsubscribe(channel);
      } catch {
        // Ignore cleanup errors
      } finally {
        subscriber.disconnect();
      }
    };

    const finish = (err: Error | null, value?: DaemonDirectoryBrowseResponse): void => {
      if (settled) return;
      settled = true;
      void cleanup().finally(() => {
        if (err) reject(err);
        else resolve(value!);
      });
    };

    subscriber.on("message", (receivedChannel, raw) => {
      if (receivedChannel !== channel) return;
      try {
        finish(null, JSON.parse(raw) as DaemonDirectoryBrowseResponse);
      } catch {
        finish(new Error("目录探测响应格式无效"));
      }
    });

    subscriber.on("error", (err) => {
      finish(err instanceof Error ? err : new Error("Redis 订阅失败"));
    });

    void subscriber
      .subscribe(channel)
      .then(() => {
        timer = setTimeout(() => {
          finish(
            new Error(
              "本地节点响应超时：请确认本地 kova-runtime 已更新到最新版本并保持在线，或直接手动输入目录路径。"
            )
          );
        }, timeoutMs);
        return publishDaemonEvent(machineId, {
          type: "fs_list",
          requestId,
          ...(payload.path ? { path: payload.path } : {}),
          ...(payload.action ? { action: payload.action } : {}),
          ...(payload.folderName ? { folderName: payload.folderName } : {}),
        });
      })
      .catch((err) => {
        finish(err instanceof Error ? err : new Error("订阅目录探测通道失败"));
      });
  });
}

const TEAM_RECONCILE_LOCK_PREFIX = "kova:team-reconcile:";

/**
 * Serializes Agent Team state reconciliation per `threadId` across concurrent
 * `/complete` callbacks, watchdog reapers, and user interventions.
 */
export async function withTeamReconcileLock<T>(
  threadId: string,
  fn: () => Promise<T>,
  options?: { ttlSeconds?: number; maxWaitMs?: number }
): Promise<T> {
  const client = getRedis();
  const key = `${TEAM_RECONCILE_LOCK_PREFIX}${threadId}`;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const ttlSeconds = options?.ttlSeconds ?? 15;
  const deadline = Date.now() + (options?.maxWaitMs ?? 8000);

  let acquired = false;
  while (Date.now() < deadline) {
    const res = await client.set(key, token, "EX", ttlSeconds, "NX").catch(() => null);
    if (res === "OK") {
      acquired = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  try {
    return await fn();
  } finally {
    if (acquired) {
      try {
        const current = await client.get(key);
        if (current === token) {
          await client.del(key);
        }
      } catch {
        // Lock expires automatically via TTL
      }
    }
  }
}

export async function isAgentRunLockActive(scopeKey: string): Promise<boolean> {
  try {
    const exists = await getRedis().exists(`${RUN_LOCK_PREFIX}${scopeKey}`);
    return exists === 1;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Multi-User Room Follow-Up Queue (Non-blocking AI turn queueing)
// ---------------------------------------------------------------------------

export interface PendingRoomAiTurn {
  userId: string;
  senderName: string;
  content: string;
  mentions: string[];
  attachmentFileIds: string[];
  targetAgentMemberId?: string | null;
  runtimeId?: string | null;
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
  queuedAt: string;
}

export async function enqueueRoomFollowUp(
  roomId: string,
  item: PendingRoomAiTurn
): Promise<number> {
  const client = getRedis();
  const key = `${ROOM_QUEUE_PREFIX}${roomId}`;
  const len = await client.rpush(key, JSON.stringify(item));
  if (len > ROOM_QUEUE_MAX_LENGTH) {
    await client.ltrim(key, -ROOM_QUEUE_MAX_LENGTH, -1);
  }
  await client.expire(key, ROOM_QUEUE_TTL_SECONDS);
  return Math.min(len, ROOM_QUEUE_MAX_LENGTH);
}

export async function dequeueAllRoomFollowUps(roomId: string): Promise<PendingRoomAiTurn[]> {
  const client = getRedis();
  const key = `${ROOM_QUEUE_PREFIX}${roomId}`;
  const multi = client.multi();
  multi.lrange(key, 0, -1);
  multi.del(key);
  const res = await multi.exec();
  const rawList = (res?.[0]?.[1] as string[] | undefined) ?? [];
  const parsed: PendingRoomAiTurn[] = [];
  for (const raw of rawList) {
    try {
      parsed.push(JSON.parse(raw) as PendingRoomAiTurn);
    } catch {
      // Ignore malformed queued entry
    }
  }
  return parsed;
}
