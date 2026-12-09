import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  roomMessages,
  rooms,
  taskActivities,
  taskAssets,
  taskComments,
  tasks,
  taskSessions,
  users,
  workspaces,
} from "@/db/schema";
import { isUserRoomMember } from "@/server/domains/auth/session";
import { appendRoomMessage } from "@/server/domains/rooms/repo";
import { listAllRuntimeMachinesAndTokens } from "@/server/domains/runtimes";
import {
  addTaskCommentRecord,
  createTaskRecord,
  updateTaskRecord,
} from "@/server/domains/tasks/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  canEditTask,
  hasWorkspacePermission,
  type TaskPriority,
  type TaskStatus,
  type WorkspaceRole,
} from "@kova/protocol";
import {
  DEFAULT_LOCAL_USER_ID,
  ensureTenantDirectories,
  getStorage,
  normalizeStorageKey,
  resolveTenantFileKey,
  workspaceArtifactsPrefix,
  workspaceRoomRootPrefix,
  workspaceUploadsPrefix,
} from "@kova/storage";

export class InternalToolError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "InternalToolError";
    this.statusCode = statusCode;
  }
}

const VALID_TASK_STATUSES = new Set<TaskStatus>([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
]);

const VALID_TASK_PRIORITIES = new Set<TaskPriority>(["urgent", "high", "medium", "low"]);

export async function getInternalWorkspaceOverview(workspaceId: string, userId?: string) {
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) {
    throw new InternalToolError("工作区不存在", 404);
  }

  const [wsRooms, wsTasks, runtimeState] = await Promise.all([
    db
      .select({
        id: rooms.id,
        name: rooms.name,
        description: rooms.description,
        members: rooms.members,
        updatedAt: rooms.updatedAt,
      })
      .from(rooms)
      .where(eq(rooms.workspaceId, workspaceId))
      .orderBy(asc(rooms.createdAt)),
    db
      .select({
        id: tasks.id,
        code: tasks.code,
        roomId: tasks.roomId,
        title: tasks.title,
        status: tasks.status,
        priority: tasks.priority,
        dueDate: tasks.dueDate,
        assigneeName: tasks.assigneeName,
      })
      .from(tasks)
      .where(eq(tasks.workspaceId, workspaceId))
      .orderBy(asc(tasks.sortOrder), desc(tasks.updatedAt)),
    listAllRuntimeMachinesAndTokens({ userId, workspaceIds: [workspaceId] }),
  ]);

  const visibleRooms = userId ? wsRooms.filter((r) => isUserRoomMember(r, userId)) : wsRooms;
  const allRoomIds = new Set(wsRooms.map((r) => r.id));
  const visibleRoomIds = new Set(visibleRooms.map((r) => r.id));
  const visibleTasks = userId
    ? wsTasks.filter((t) => !t.roomId || !allRoomIds.has(t.roomId) || visibleRoomIds.has(t.roomId))
    : wsTasks;

  const taskCounts: Record<TaskStatus, number> & { total: number } = {
    total: visibleTasks.length,
    backlog: 0,
    todo: 0,
    in_progress: 0,
    in_review: 0,
    blocked: 0,
  };
  for (const t of visibleTasks) {
    if (t.status in taskCounts) {
      taskCounts[t.status as TaskStatus] += 1;
    }
  }

  const wsMachines = runtimeState.machines
    .filter((m) => m.workspaceId === workspaceId)
    .map((m) => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      status: m.status,
      sandboxState: m.sandboxState,
      runtimes: m.runtimes.map((r) => ({
        id: r.id,
        provider: r.provider,
        displayName: r.displayName,
        status: r.status,
      })),
    }));

  return {
    workspace: {
      id: ws.id,
      name: ws.name,
      keyPrefix: ws.keyPrefix,
      description: ws.description ?? undefined,
    },
    rooms: visibleRooms.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description ?? undefined,
      updatedAt: r.updatedAt.toISOString(),
    })),
    taskCounts,
    recentTasks: visibleTasks.slice(0, 12),
    runtimes: wsMachines,
  };
}

export async function listInternalRooms(workspaceId: string, userId?: string) {
  const rows = await db
    .select({
      id: rooms.id,
      name: rooms.name,
      description: rooms.description,
      members: rooms.members,
      updatedAt: rooms.updatedAt,
      messageCount: sql<number>`(SELECT count(*)::int FROM room_messages rm WHERE rm.room_id = ${rooms.id})`,
    })
    .from(rooms)
    .where(eq(rooms.workspaceId, workspaceId))
    .orderBy(asc(rooms.createdAt));

  const visibleRows = userId ? rows.filter((r) => isUserRoomMember(r, userId)) : rows;

  return visibleRows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description ?? undefined,
    memberNames: (r.members ?? []).map((m) => `${m.name} (@${m.handle})`),
    messageCount: Number(r.messageCount ?? 0),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

async function resolveWorkspaceRoom(workspaceId: string, roomIdOrName: string, userId?: string) {
  const query = roomIdOrName.trim();
  if (!query) {
    throw new InternalToolError("缺少 roomId 参数", 400);
  }
  const matched = await db
    .select()
    .from(rooms)
    .where(
      and(eq(rooms.workspaceId, workspaceId), or(eq(rooms.id, query), ilike(rooms.name, query)))
    );

  const visible = userId ? matched.filter((r) => isUserRoomMember(r, userId)) : matched;
  const [room] = visible;

  if (!room) {
    throw new InternalToolError(`未在当前工作区找到可访问的群聊: ${query}`, 404);
  }
  return room;
}

export async function getInternalRoomMessages(
  workspaceId: string,
  roomIdOrName: string,
  rawLimit = 30,
  userId?: string
) {
  const room = await resolveWorkspaceRoom(workspaceId, roomIdOrName, userId);
  const limit = Math.max(1, Math.min(100, Math.floor(Number(rawLimit) || 30)));

  const rows = await db
    .select()
    .from(roomMessages)
    .where(eq(roomMessages.roomId, room.id))
    .orderBy(desc(roomMessages.createdAt))
    .limit(limit);

  return {
    room: {
      id: room.id,
      name: room.name,
      description: room.description ?? undefined,
    },
    messages: rows.reverse().map((m) => ({
      id: m.id,
      senderName: m.senderName,
      senderHandle: m.senderHandle,
      senderKind: m.senderKind,
      content: m.content,
      modelLabel: m.modelLabel ?? undefined,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

export async function postInternalRoomMessage(
  workspaceId: string,
  roomIdOrName: string,
  input: {
    content: string;
    senderName?: string;
    senderHandle?: string;
  },
  userId?: string
) {
  const content = input.content?.trim();
  if (!content) {
    throw new InternalToolError("消息内容不能为空", 400);
  }

  const room = await resolveWorkspaceRoom(workspaceId, roomIdOrName, userId);
  const agentMember = (room.members ?? []).find((m) => m.kind === "agent");
  const message = await appendRoomMessage(room.id, {
    senderId: agentMember?.id ?? "member-agent-kova",
    senderName: input.senderName?.trim() || agentMember?.name || "kova",
    senderHandle: input.senderHandle?.trim() || agentMember?.handle || "kova",
    senderKind: "agent",
    content,
    modelLabel: "kova-mcp",
  });

  await publishWorkbenchEvent({
    type: "room_message_added",
    roomId: room.id,
    message,
  });

  return {
    roomId: room.id,
    roomName: room.name,
    message,
  };
}

async function filterRowsByAccessibleRoom<T extends { roomId: string }>(
  workspaceId: string,
  rows: T[],
  userId?: string
): Promise<T[]> {
  if (!userId || rows.length === 0) return rows;
  const wsRooms = await db
    .select({ id: rooms.id, members: rooms.members })
    .from(rooms)
    .where(eq(rooms.workspaceId, workspaceId));
  const roomMap = new Map(wsRooms.map((r) => [r.id, r]));
  return rows.filter((row) => {
    if (!row.roomId) return true;
    const room = roomMap.get(row.roomId);
    return !room || isUserRoomMember(room, userId);
  });
}

export async function listInternalTasks(
  workspaceId: string,
  filters?: {
    status?: string;
    priority?: string;
    query?: string;
    limit?: number;
  },
  userId?: string
) {
  const conditions = [eq(tasks.workspaceId, workspaceId)];

  if (filters?.status && VALID_TASK_STATUSES.has(filters.status as TaskStatus)) {
    conditions.push(eq(tasks.status, filters.status));
  }
  if (filters?.priority && VALID_TASK_PRIORITIES.has(filters.priority as TaskPriority)) {
    conditions.push(eq(tasks.priority, filters.priority));
  }
  if (filters?.query?.trim()) {
    const pattern = `%${filters.query.trim()}%`;
    conditions.push(
      or(
        ilike(tasks.code, pattern),
        ilike(tasks.title, pattern),
        ilike(tasks.description, pattern)
      )!
    );
  }

  const limit = Math.max(1, Math.min(100, Math.floor(Number(filters?.limit) || 50)));

  const rows = await db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(asc(tasks.sortOrder), desc(tasks.updatedAt))
    .limit(limit * 2);

  const visibleRows = (await filterRowsByAccessibleRoom(workspaceId, rows, userId)).slice(0, limit);

  return visibleRows.map((t) => ({
    id: t.id,
    code: t.code,
    roomId: t.roomId,
    title: t.title,
    description: t.description ?? undefined,
    status: t.status as TaskStatus,
    priority: t.priority as TaskPriority,
    dueDate: t.dueDate ?? undefined,
    assigneeName: t.assigneeName,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }));
}

async function resolveWorkspaceTaskRow(workspaceId: string, taskIdOrCode: string, userId?: string) {
  const key = taskIdOrCode.trim();
  if (!key) {
    throw new InternalToolError("缺少 taskId 或任务编号", 400);
  }

  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), or(eq(tasks.id, key), ilike(tasks.code, key))))
    .limit(1);

  if (!row) {
    throw new InternalToolError(`未在当前工作区找到任务: ${key}`, 404);
  }

  if (userId && row.roomId) {
    const [room] = await db
      .select({ id: rooms.id, members: rooms.members })
      .from(rooms)
      .where(and(eq(rooms.id, row.roomId), eq(rooms.workspaceId, workspaceId)))
      .limit(1);
    if (room && !isUserRoomMember(room, userId)) {
      throw new InternalToolError("无权访问属于其他私密群聊的任务", 403);
    }
  }

  return row;
}

export async function getInternalTaskDetail(
  workspaceId: string,
  taskIdOrCode: string,
  userId?: string
) {
  const row = await resolveWorkspaceTaskRow(workspaceId, taskIdOrCode, userId);

  const [activities, comments, assets, sessions] = await Promise.all([
    db
      .select()
      .from(taskActivities)
      .where(eq(taskActivities.taskId, row.id))
      .orderBy(desc(taskActivities.createdAt))
      .limit(20),
    db
      .select()
      .from(taskComments)
      .where(eq(taskComments.taskId, row.id))
      .orderBy(asc(taskComments.createdAt)),
    db
      .select()
      .from(taskAssets)
      .where(eq(taskAssets.taskId, row.id))
      .orderBy(desc(taskAssets.createdAt)),
    db
      .select({
        id: taskSessions.id,
        title: taskSessions.title,
        runtimeId: taskSessions.runtimeId,
        updatedAt: taskSessions.updatedAt,
      })
      .from(taskSessions)
      .where(
        userId
          ? and(
              eq(taskSessions.taskId, row.id),
              eq(taskSessions.createdByUserId, userId),
              isNull(taskSessions.deletedAt)
            )
          : and(eq(taskSessions.taskId, row.id), isNull(taskSessions.deletedAt))
      )
      .orderBy(desc(taskSessions.updatedAt)),
  ]);

  return {
    id: row.id,
    code: row.code,
    workspaceId: row.workspaceId,
    roomId: row.roomId,
    title: row.title,
    description: row.description ?? undefined,
    status: row.status as TaskStatus,
    priority: row.priority as TaskPriority,
    dueDate: row.dueDate ?? undefined,
    assigneeName: row.assigneeName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    comments: comments.map((c) => ({
      id: c.id,
      authorName: c.authorName,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
    })),
    activities: activities.map((a) => ({
      id: a.id,
      actorName: a.actorName,
      action: a.action,
      summary: a.summary,
      createdAt: a.createdAt.toISOString(),
    })),
    assets: assets.map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      pathOrUrl: a.pathOrUrl ?? undefined,
      sourceTool: a.sourceTool ?? undefined,
      createdAt: a.createdAt.toISOString(),
    })),
    sessions: sessions.map((s) => ({
      id: s.id,
      title: s.title,
      runtimeId: s.runtimeId ?? undefined,
      updatedAt: s.updatedAt.toISOString(),
    })),
  };
}

export async function createInternalTask(
  workspaceId: string,
  input: {
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    dueDate?: string;
    assigneeName?: string;
    roomId?: string;
  },
  userId?: string
) {
  const title = input.title?.trim();
  if (!title) {
    throw new InternalToolError("任务标题不能为空", 400);
  }

  let resolvedRoomId = input.roomId?.trim() ?? "";
  if (resolvedRoomId) {
    const room = await resolveWorkspaceRoom(workspaceId, resolvedRoomId, userId);
    resolvedRoomId = room.id;
  }

  const status =
    input.status && VALID_TASK_STATUSES.has(input.status as TaskStatus)
      ? (input.status as TaskStatus)
      : "todo";
  const priority =
    input.priority && VALID_TASK_PRIORITIES.has(input.priority as TaskPriority)
      ? (input.priority as TaskPriority)
      : "medium";

  const task = await createTaskRecord({
    workspaceId,
    roomId: resolvedRoomId,
    createdByUserId: userId,
    title,
    description: input.description,
    status,
    priority,
    dueDate: input.dueDate,
    assigneeName: input.assigneeName,
  });

  await publishWorkbenchEvent({ type: "task_created", task });
  return task;
}

export async function updateInternalTask(
  workspaceId: string,
  taskIdOrCode: string,
  patch: {
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    dueDate?: string;
    assigneeName?: string;
  },
  actor?: { userId?: string; role?: WorkspaceRole } | string
) {
  const userId = typeof actor === "string" ? actor : actor?.userId;
  const role: WorkspaceRole = typeof actor === "string" ? "member" : (actor?.role ?? "member");
  const existing = await resolveWorkspaceTaskRow(workspaceId, taskIdOrCode, userId);

  if (userId && !hasWorkspacePermission(role, "task:update_any")) {
    const [userRow] = await db
      .select({ id: users.id, name: users.name, handle: users.handle })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const taskActor = userRow ?? { id: userId };
    if (!canEditTask(role, existing, taskActor)) {
      throw new InternalToolError("仅任务创建人、负责人或工作区管理员可编辑此任务", 403);
    }
  }

  if (patch.status !== undefined && !VALID_TASK_STATUSES.has(patch.status as TaskStatus)) {
    throw new InternalToolError(
      `无效的任务状态: ${patch.status}（允许值: backlog / todo / in_progress / in_review / blocked）`,
      400
    );
  }
  if (patch.priority !== undefined && !VALID_TASK_PRIORITIES.has(patch.priority as TaskPriority)) {
    throw new InternalToolError(
      `无效的优先级: ${patch.priority}（允许值: urgent / high / medium / low）`,
      400
    );
  }

  const updated = await updateTaskRecord(existing.id, {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.status !== undefined ? { status: patch.status as TaskStatus } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority as TaskPriority } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
    ...(patch.assigneeName !== undefined ? { assigneeName: patch.assigneeName } : {}),
  });

  await publishWorkbenchEvent({ type: "task_updated", task: updated });
  return updated;
}

export async function addInternalTaskComment(
  workspaceId: string,
  taskIdOrCode: string,
  input: {
    content: string;
    authorName?: string;
  },
  userId?: string
) {
  const content = input.content?.trim();
  if (!content) {
    throw new InternalToolError("评论内容不能为空", 400);
  }

  const existing = await resolveWorkspaceTaskRow(workspaceId, taskIdOrCode, userId);
  const result = await addTaskCommentRecord(existing.id, {
    content,
    authorName: input.authorName?.trim() || "kova",
  });

  await publishWorkbenchEvent({ type: "task_updated", task: result.task });
  return result;
}

export type InternalFileScope = "personal" | "workspace" | "room" | "uploads" | "artifacts";

function resolveInternalStorageKey(
  workspaceId: string,
  userId: string,
  scope: InternalFileScope,
  relativePath = "",
  allowEmpty = false,
  roomId?: string
): string {
  if (scope === "personal" || scope === "workspace") {
    return resolveTenantFileKey({ workspaceId, userId }, scope, relativePath, allowEmpty);
  }
  if (scope === "room") {
    if (!roomId?.trim()) {
      throw new InternalToolError("当前上下文缺少群聊 roomId，无法访问 room 目录", 400);
    }
    const basePrefix = workspaceRoomRootPrefix(workspaceId, roomId.trim());
    const cleanRel = normalizeStorageKey(relativePath, allowEmpty);
    return cleanRel ? `${basePrefix}/${cleanRel}` : basePrefix;
  }
  const basePrefix =
    scope === "uploads"
      ? workspaceUploadsPrefix(workspaceId)
      : workspaceArtifactsPrefix(workspaceId);
  const cleanRel = normalizeStorageKey(relativePath, allowEmpty);
  return cleanRel ? `${basePrefix}/${cleanRel}` : basePrefix;
}

export async function listInternalStorageFiles(params: {
  workspaceId: string;
  userId?: string;
  roomId?: string;
  scope: InternalFileScope;
  path?: string;
}) {
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const storage = getStorage();
  await ensureTenantDirectories(storage, { workspaceId: params.workspaceId, userId });
  const key = resolveInternalStorageKey(
    params.workspaceId,
    userId,
    params.scope,
    params.path ?? "",
    true,
    params.roomId
  );
  const entries = await storage.listDir(key);
  return {
    scope: params.scope,
    path: params.path ?? "",
    driver: storage.driver,
    entries,
  };
}

export async function readInternalStorageFile(params: {
  workspaceId: string;
  userId?: string;
  roomId?: string;
  scope: InternalFileScope;
  path: string;
}) {
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const storage = getStorage();
  const key = resolveInternalStorageKey(
    params.workspaceId,
    userId,
    params.scope,
    params.path,
    false,
    params.roomId
  );
  const text = await storage.readText(key);
  if (text === null) {
    throw new InternalToolError(`文件不存在: ${params.path}`, 404);
  }
  return {
    scope: params.scope,
    path: params.path,
    content: text,
  };
}

export async function writeInternalStorageFile(params: {
  workspaceId: string;
  userId?: string;
  roomId?: string;
  scope: Exclude<InternalFileScope, "uploads">;
  path: string;
  content: string;
}) {
  const userId = params.userId?.trim() || DEFAULT_LOCAL_USER_ID;
  const storage = getStorage();
  await ensureTenantDirectories(storage, { workspaceId: params.workspaceId, userId });
  const key = resolveInternalStorageKey(
    params.workspaceId,
    userId,
    params.scope,
    params.path,
    false,
    params.roomId
  );
  await storage.writeFile(key, params.content);
  return {
    scope: params.scope,
    path: params.path,
    storageKey: key,
    bytes: Buffer.byteLength(params.content, "utf8"),
  };
}
