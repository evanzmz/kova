import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agentRuntimes,
  agents,
  harnessSessions,
  taskActivities,
  taskAssets,
  taskComments,
  tasks,
  taskSessionMessages,
  taskSessions,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { makeTaskSessionScopeKey } from "@/server/infra/realtime";
import {
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type ChatMessageItem,
  type MemberKind,
  type TaskActivityAction,
  type TaskAsset,
  type TaskAssetKind,
  type TaskComment,
  type TaskItem,
  type TaskPriority,
  type TaskSession,
  type TaskStatus,
} from "@/types/workbench";

export interface TaskActor {
  name: string;
  initial: string;
}

const DEFAULT_ACTOR: TaskActor = { name: "kova", initial: "M" };

function resolveActor(actor?: TaskActor): TaskActor {
  if (!actor?.name?.trim()) return DEFAULT_ACTOR;
  const name = actor.name.trim();
  return {
    name,
    initial: actor.initial?.trim() || name.charAt(0).toUpperCase() || "U",
  };
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export async function getTaskWorkspaceId(taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: tasks.workspaceId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  return row?.workspaceId ?? null;
}

export class TaskValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "TaskValidationError";
  }
}

interface ResolvedHumanAssignee {
  userId: string;
  name: string;
  initial: string;
}

const KNOWN_AGENT_ALIASES = new Set([
  "kova",
  "云端 harness",
  "云端默认 kova",
  "harness",
  "agent",
  "ai",
  "codex",
  "claude",
  "claude code",
  "pi",
]);

async function isAgentAssigneeLabel(workspaceId: string, rawLabel: string): Promise<boolean> {
  const clean = rawLabel.trim().toLowerCase().replace(/^@/, "");
  if (!clean) return false;
  if (KNOWN_AGENT_ALIASES.has(clean)) return true;

  const [wsAgents, wsRuntimes] = await Promise.all([
    db
      .select({ id: agents.id, name: agents.name, handle: agents.handle })
      .from(agents)
      .where(eq(agents.workspaceId, workspaceId)),
    db
      .select({
        id: agentRuntimes.id,
        displayName: agentRuntimes.displayName,
        provider: agentRuntimes.provider,
      })
      .from(agentRuntimes)
      .where(eq(agentRuntimes.workspaceId, workspaceId)),
  ]);

  if (
    wsAgents.some(
      (a) =>
        a.id.toLowerCase() === clean ||
        a.name.trim().toLowerCase() === clean ||
        a.handle.trim().toLowerCase() === clean
    )
  ) {
    return true;
  }

  return wsRuntimes.some(
    (rt) =>
      rt.id.toLowerCase() === clean ||
      rt.displayName.trim().toLowerCase() === clean ||
      rt.provider.trim().toLowerCase() === clean
  );
}

/**
 * Enforces that a task assignee MUST be a real human member of `workspaceId`.
 * Rejects AI agents, local runtimes, and unknown/external names with HTTP 400.
 */
async function resolveHumanWorkspaceAssignee(
  workspaceId: string,
  input: {
    assigneeUserId?: string | null;
    assigneeName?: string | null;
    fallbackUserId?: string | null;
  }
): Promise<ResolvedHumanAssignee> {
  const memberUsers = await db
    .select({
      userId: workspaceMembers.userId,
      name: users.name,
      handle: users.handle,
      avatarText: users.avatarText,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId));

  const toResolved = (member: (typeof memberUsers)[number]): ResolvedHumanAssignee => {
    const cleanName = member.name.trim() || member.handle.trim() || "成员";
    const initial = member.avatarText?.trim() || cleanName.charAt(0).toUpperCase() || "U";
    return {
      userId: member.userId,
      name: cleanName,
      initial,
    };
  };

  const explicitUserId = input.assigneeUserId?.trim();
  const rawName = input.assigneeName?.trim() ?? "";

  if (explicitUserId) {
    const matched = memberUsers.find((m) => m.userId === explicitUserId);
    if (!matched) {
      throw new TaskValidationError(
        "任务只能分派给当前工作区内的真人成员，不能分派给 AI Agent 或非工作区成员"
      );
    }
    return toResolved(matched);
  }

  if (rawName) {
    const normalized = rawName.toLowerCase();
    const normalizedHandle = normalized.replace(/^@/, "");
    const matched = memberUsers.find(
      (m) =>
        m.name.trim().toLowerCase() === normalized ||
        m.handle.trim().toLowerCase() === normalizedHandle
    );
    if (!matched) {
      if (await isAgentAssigneeLabel(workspaceId, rawName)) {
        throw new TaskValidationError(
          `任务只能分派给工作区内的真人成员，不能分派给 AI Agent（「${rawName}」）；应由人类负责人自主选择由哪个 Agent 执行。`
        );
      }
      throw new TaskValidationError(
        `任务只能分派给当前工作区内的真人成员（未找到成员「${rawName}」）`
      );
    }
    return toResolved(matched);
  }

  const fallbackId = input.fallbackUserId?.trim();
  if (fallbackId) {
    const fallbackMember = memberUsers.find((m) => m.userId === fallbackId);
    if (fallbackMember) {
      return toResolved(fallbackMember);
    }
  }

  if (memberUsers.length > 0 && !fallbackId) {
    return toResolved(memberUsers[0]);
  }

  throw new TaskValidationError("任务负责人必须是当前工作区内的真人成员");
}

export async function getTaskMeta(taskId: string): Promise<{
  workspaceId: string;
  roomId: string;
  createdByUserId: string | null;
  assigneeUserId: string | null;
  assigneeName: string;
} | null> {
  const [row] = await db
    .select({
      workspaceId: tasks.workspaceId,
      roomId: tasks.roomId,
      createdByUserId: tasks.createdByUserId,
      assigneeUserId: tasks.assigneeUserId,
      assigneeName: tasks.assigneeName,
    })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  return row ?? null;
}

export async function getTaskAssetMeta(
  taskId: string,
  assetId: string
): Promise<{
  id: string;
  taskId: string;
  sessionId: string | null;
  sessionOwnerUserId: string | null;
} | null> {
  const [asset] = await db
    .select({
      id: taskAssets.id,
      taskId: taskAssets.taskId,
      sessionId: taskAssets.sessionId,
    })
    .from(taskAssets)
    .where(and(eq(taskAssets.id, assetId), eq(taskAssets.taskId, taskId)))
    .limit(1);
  if (!asset) return null;

  let sessionOwnerUserId: string | null = null;
  if (asset.sessionId) {
    const info = await getTaskSessionOwnerInfo(asset.sessionId, { includeDeleted: true });
    sessionOwnerUserId = info?.createdByUserId ?? null;
  }

  return {
    id: asset.id,
    taskId: asset.taskId,
    sessionId: asset.sessionId ?? null,
    sessionOwnerUserId,
  };
}

export async function getTaskSessionWorkspaceId(sessionId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: taskSessions.workspaceId })
    .from(taskSessions)
    .where(eq(taskSessions.id, sessionId))
    .limit(1);
  return row?.workspaceId ?? null;
}

export async function getTaskSessionOwnerInfo(
  sessionId: string,
  options?: { includeDeleted?: boolean }
): Promise<{ workspaceId: string; taskId: string; createdByUserId: string | null } | null> {
  const [row] = await db
    .select({
      workspaceId: taskSessions.workspaceId,
      taskId: taskSessions.taskId,
      createdByUserId: taskSessions.createdByUserId,
    })
    .from(taskSessions)
    .where(
      options?.includeDeleted
        ? eq(taskSessions.id, sessionId)
        : and(eq(taskSessions.id, sessionId), isNull(taskSessions.deletedAt))
    )
    .limit(1);
  if (!row) return null;
  if (row.createdByUserId) {
    return {
      workspaceId: row.workspaceId,
      taskId: row.taskId,
      createdByUserId: row.createdByUserId,
    };
  }
  const [firstHuman] = await db
    .select({ senderId: taskSessionMessages.senderId })
    .from(taskSessionMessages)
    .where(
      and(eq(taskSessionMessages.sessionId, sessionId), eq(taskSessionMessages.senderKind, "human"))
    )
    .orderBy(asc(taskSessionMessages.createdAt))
    .limit(1);
  return {
    workspaceId: row.workspaceId,
    taskId: row.taskId,
    createdByUserId: firstHuman?.senderId ?? null,
  };
}

export async function hydrateTaskById(taskId: string): Promise<TaskItem | null> {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!row) return null;

  const [activityRows, commentRows, assetRows] = await Promise.all([
    db
      .select()
      .from(taskActivities)
      .where(eq(taskActivities.taskId, taskId))
      .orderBy(asc(taskActivities.createdAt)),
    db
      .select()
      .from(taskComments)
      .where(eq(taskComments.taskId, taskId))
      .orderBy(asc(taskComments.createdAt)),
    db
      .select()
      .from(taskAssets)
      .where(eq(taskAssets.taskId, taskId))
      .orderBy(asc(taskAssets.createdAt)),
  ]);

  return {
    id: row.id,
    code: row.code,
    workspaceId: row.workspaceId,
    roomId: row.roomId,
    createdByUserId: row.createdByUserId ?? undefined,
    title: row.title,
    description: row.description ?? undefined,
    status: row.status as TaskStatus,
    priority: (row.priority as TaskPriority) ?? "medium",
    dueDate: row.dueDate ?? undefined,
    assigneeUserId: row.assigneeUserId ?? undefined,
    assigneeName: row.assigneeName,
    assigneeInitial: row.assigneeInitial,
    activities: activityRows.map((a) => ({
      id: a.id,
      actorName: a.actorName,
      actorInitial: a.actorInitial,
      action: a.action as TaskActivityAction,
      summary: a.summary,
      createdAt: toIso(a.createdAt),
    })),
    comments: commentRows.map((c) => ({
      id: c.id,
      authorName: c.authorName,
      authorInitial: c.authorInitial,
      content: c.content,
      createdAt: toIso(c.createdAt),
    })),
    assets: assetRows.map((asset) => ({
      id: asset.id,
      taskId: asset.taskId,
      sessionId: asset.sessionId ?? undefined,
      kind: asset.kind as TaskAssetKind,
      title: asset.title,
      pathOrUrl: asset.pathOrUrl ?? undefined,
      content: asset.content ?? undefined,
      sourceTool: asset.sourceTool ?? undefined,
      createdAt: toIso(asset.createdAt),
    })),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function createTaskRecord(input: {
  workspaceId: string;
  roomId: string;
  createdByUserId?: string;
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: string;
  assigneeUserId?: string;
  assigneeName?: string;
  actor?: TaskActor;
}): Promise<TaskItem> {
  const now = new Date();
  const actor = resolveActor(input.actor);
  const resolvedAssignee = await resolveHumanWorkspaceAssignee(input.workspaceId, {
    assigneeUserId: input.assigneeUserId,
    assigneeName: input.assigneeName,
    fallbackUserId: input.createdByUserId,
  });
  const assigneeName = resolvedAssignee.name;
  const assigneeInitial = resolvedAssignee.initial;
  const resolvedAssigneeUserId = resolvedAssignee.userId;
  const taskId = `task-${randomUUID().slice(0, 8)}`;
  const actId = `act-${randomUUID().slice(0, 8)}`;

  const createdCode = await db.transaction(async (tx) => {
    const [ws] = await tx
      .update(workspaces)
      .set({ taskCounter: sql`${workspaces.taskCounter} + 1` })
      .where(eq(workspaces.id, input.workspaceId))
      .returning();

    if (!ws) {
      throw new Error("Workspace not found");
    }

    const [minSortRow] = await tx
      .select({ minOrder: sql<number | null>`MIN(${tasks.sortOrder})` })
      .from(tasks)
      .where(eq(tasks.workspaceId, ws.id));

    const nextSortOrder = typeof minSortRow?.minOrder === "number" ? minSortRow.minOrder - 1 : 0;
    const code = `${ws.keyPrefix}-${ws.taskCounter}`;

    await tx.insert(tasks).values({
      id: taskId,
      code,
      workspaceId: ws.id,
      roomId: input.roomId,
      createdByUserId: input.createdByUserId ?? null,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      status: input.status ?? "backlog",
      priority: input.priority ?? "medium",
      dueDate: input.dueDate?.trim() || null,
      assigneeUserId: resolvedAssigneeUserId,
      assigneeName,
      assigneeInitial,
      sortOrder: nextSortOrder,
      createdAt: now,
      updatedAt: now,
    });

    await tx.insert(taskActivities).values({
      id: actId,
      taskId,
      actorName: actor.name,
      actorInitial: actor.initial,
      action: "created",
      summary: "创建了这个任务",
      createdAt: now,
    });

    return code;
  });

  const nowIso = now.toISOString();
  return {
    id: taskId,
    code: createdCode,
    workspaceId: input.workspaceId,
    roomId: input.roomId,
    createdByUserId: input.createdByUserId,
    title: input.title.trim(),
    description: input.description?.trim() || undefined,
    status: input.status ?? "backlog",
    priority: input.priority ?? "medium",
    dueDate: input.dueDate?.trim() || undefined,
    assigneeUserId: resolvedAssigneeUserId ?? undefined,
    assigneeName,
    assigneeInitial,
    activities: [
      {
        id: actId,
        actorName: actor.name,
        actorInitial: actor.initial,
        action: "created",
        summary: "创建了这个任务",
        createdAt: nowIso,
      },
    ],
    comments: [],
    assets: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateTaskRecord(
  taskId: string,
  patch: Partial<
    Pick<
      TaskItem,
      | "title"
      | "description"
      | "status"
      | "priority"
      | "dueDate"
      | "assigneeName"
      | "assigneeUserId"
    >
  >,
  actorInput?: TaskActor
): Promise<TaskItem> {
  const now = new Date();
  const actor = resolveActor(actorInput);

  const [preExisting] = await db
    .select({
      workspaceId: tasks.workspaceId,
      assigneeUserId: tasks.assigneeUserId,
      assigneeName: tasks.assigneeName,
    })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!preExisting) {
    throw new Error("Task not found");
  }

  let nextAssignee: ResolvedHumanAssignee | null = null;
  if (patch.assigneeUserId !== undefined || patch.assigneeName !== undefined) {
    const rawName = patch.assigneeName?.trim() ?? "";
    const explicitUserId = patch.assigneeUserId?.trim() ?? "";
    if (!explicitUserId && !rawName) {
      throw new TaskValidationError("任务负责人不能为空，必须指定一位工作区真人成员");
    }
    nextAssignee = await resolveHumanWorkspaceAssignee(preExisting.workspaceId, {
      assigneeUserId: explicitUserId || undefined,
      assigneeName: rawName || undefined,
    });
  }

  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
    if (!existing) {
      throw new Error("Task not found");
    }

    const updates: Partial<typeof tasks.$inferInsert> = { updatedAt: now };
    const newActivities: (typeof taskActivities.$inferInsert)[] = [];

    if (patch.status && patch.status !== existing.status) {
      const fromLabel = TASK_STATUS_LABEL[existing.status as TaskStatus];
      const toLabel = TASK_STATUS_LABEL[patch.status];
      updates.status = patch.status;
      newActivities.push({
        id: `act-${randomUUID().slice(0, 8)}`,
        taskId,
        actorName: actor.name,
        actorInitial: actor.initial,
        action: "status_changed",
        summary: `状态从 ${fromLabel} 改为 ${toLabel}`,
        createdAt: now,
      });
    }

    if (patch.priority && patch.priority !== existing.priority) {
      const fromLabel = TASK_PRIORITY_LABEL[(existing.priority as TaskPriority) ?? "medium"];
      const toLabel = TASK_PRIORITY_LABEL[patch.priority];
      updates.priority = patch.priority;
      newActivities.push({
        id: `act-${randomUUID().slice(0, 8)}`,
        taskId,
        actorName: actor.name,
        actorInitial: actor.initial,
        action: "priority_changed",
        summary: `优先级从 ${fromLabel} 改为 ${toLabel}`,
        createdAt: now,
      });
    }

    if (patch.dueDate !== undefined) {
      const nextDue = patch.dueDate.trim() || null;
      if (nextDue !== existing.dueDate) {
        updates.dueDate = nextDue;
        newActivities.push({
          id: `act-${randomUUID().slice(0, 8)}`,
          taskId,
          actorName: actor.name,
          actorInitial: actor.initial,
          action: "due_date_changed",
          summary: nextDue ? `将截止日期设为 ${nextDue}` : "清除了截止日期",
          createdAt: now,
        });
      }
    }

    if (nextAssignee) {
      if (
        nextAssignee.name !== existing.assigneeName ||
        nextAssignee.userId !== existing.assigneeUserId
      ) {
        updates.assigneeName = nextAssignee.name;
        updates.assigneeInitial = nextAssignee.initial;
        updates.assigneeUserId = nextAssignee.userId;
        if (nextAssignee.name !== existing.assigneeName) {
          newActivities.push({
            id: `act-${randomUUID().slice(0, 8)}`,
            taskId,
            actorName: actor.name,
            actorInitial: actor.initial,
            action: "assignee_changed",
            summary: `负责人从 ${existing.assigneeName} 改为 ${nextAssignee.name}`,
            createdAt: now,
          });
        }
      }
    }

    let contentUpdated = false;
    if (
      typeof patch.title === "string" &&
      patch.title.trim() &&
      patch.title.trim() !== existing.title
    ) {
      updates.title = patch.title.trim();
      contentUpdated = true;
    }
    if (typeof patch.description === "string") {
      const nextDesc = patch.description.trim() || null;
      if (nextDesc !== existing.description) {
        updates.description = nextDesc;
        contentUpdated = true;
      }
    }
    if (contentUpdated && newActivities.length === 0) {
      newActivities.push({
        id: `act-${randomUUID().slice(0, 8)}`,
        taskId,
        actorName: actor.name,
        actorInitial: actor.initial,
        action: "updated",
        summary: "更新了任务内容",
        createdAt: now,
      });
    }

    await tx.update(tasks).set(updates).where(eq(tasks.id, taskId));
    if (newActivities.length > 0) {
      await tx.insert(taskActivities).values(newActivities);
    }
  });

  const hydrated = await hydrateTaskById(taskId);
  if (!hydrated) {
    throw new Error("Task not found");
  }
  return hydrated;
}

export async function reorderWorkspaceTasks(
  workspaceId: string,
  orderedTaskIds: string[]
): Promise<string[]> {
  await db.transaction(async (tx) => {
    for (let idx = 0; idx < orderedTaskIds.length; idx++) {
      await tx
        .update(tasks)
        .set({ sortOrder: idx })
        .where(and(eq(tasks.id, orderedTaskIds[idx]), eq(tasks.workspaceId, workspaceId)));
    }
  });

  return orderedTaskIds;
}

export async function addTaskCommentRecord(
  taskId: string,
  input: { content: string; authorName?: string; actor?: TaskActor }
): Promise<{ task: TaskItem; comment: TaskComment }> {
  const [existing] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!existing) {
    throw new Error("Task not found");
  }

  const now = new Date();
  const actor = resolveActor(input.actor);
  const authorName = input.authorName?.trim() || actor.name;
  const authorInitial = authorName.charAt(0).toUpperCase() || "U";
  const commentId = `cmt-${randomUUID().slice(0, 8)}`;

  await db.transaction(async (tx) => {
    await tx.insert(taskComments).values({
      id: commentId,
      taskId,
      authorName,
      authorInitial,
      content: input.content.trim(),
      createdAt: now,
    });
    await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, taskId));
  });

  const task = await hydrateTaskById(taskId);
  if (!task) {
    throw new Error("Task not found");
  }

  return {
    task,
    comment: {
      id: commentId,
      authorName,
      authorInitial,
      content: input.content.trim(),
      createdAt: now.toISOString(),
    },
  };
}

export async function createTaskSessionRecord(
  taskId: string,
  options?: {
    title?: string;
    autoTransitionStatus?: boolean;
    agentId?: string;
    agentName?: string;
    runtimeId?: string;
    createdByUserId?: string;
    actor?: TaskActor;
  }
): Promise<{ session: TaskSession; task: TaskItem }> {
  const now = new Date();
  const actor = resolveActor(options?.actor);
  const createdByUserId = options?.createdByUserId?.trim() || null;
  const sessionId = `ts-${randomUUID().slice(0, 8)}`;

  const createdSession = await db.transaction(async (tx) => {
    const [existingTask] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
    if (!existingTask) {
      throw new Error("Task not found");
    }

    const existingSessions = await tx
      .select({ id: taskSessions.id })
      .from(taskSessions)
      .where(
        createdByUserId
          ? and(eq(taskSessions.taskId, taskId), eq(taskSessions.createdByUserId, createdByUserId))
          : eq(taskSessions.taskId, taskId)
      );
    const sessionNumber = existingSessions.length + 1;
    const title = options?.title?.trim() || `会话 #${sessionNumber}`;
    const resolvedAgentId = options?.agentId?.trim() || null;
    const resolvedRuntimeId = options?.runtimeId?.trim() || null;
    const resolvedAgentName = options?.agentName?.trim() || "Kova";

    await tx.insert(taskSessions).values({
      id: sessionId,
      taskId: existingTask.id,
      workspaceId: existingTask.workspaceId,
      createdByUserId,
      title,
      agentId: resolvedAgentId,
      agentName: resolvedAgentName,
      runtimeId: resolvedRuntimeId,
      createdAt: now,
      updatedAt: now,
    });

    const newActivities: (typeof taskActivities.$inferInsert)[] = [];
    const taskUpdate: Partial<typeof tasks.$inferInsert> = { updatedAt: now };

    if (
      options?.autoTransitionStatus &&
      (existingTask.status === "backlog" || existingTask.status === "todo")
    ) {
      const prevLabel = TASK_STATUS_LABEL[existingTask.status as TaskStatus];
      taskUpdate.status = "in_progress";
      newActivities.push({
        id: `act-${randomUUID().slice(0, 8)}`,
        taskId: existingTask.id,
        actorName: actor.name,
        actorInitial: actor.initial,
        action: "status_changed",
        summary: `启动任务，状态从 ${prevLabel} 改为 进行中`,
        createdAt: now,
      });
    }

    newActivities.push({
      id: `act-${randomUUID().slice(0, 8)}`,
      taskId: existingTask.id,
      actorName: actor.name,
      actorInitial: actor.initial,
      action: "session_created",
      summary: `创建了私聊执行${title}`,
      createdAt: now,
    });

    await tx.update(tasks).set(taskUpdate).where(eq(tasks.id, existingTask.id));
    await tx.insert(taskActivities).values(newActivities);

    return {
      id: sessionId,
      taskId: existingTask.id,
      workspaceId: existingTask.workspaceId,
      createdByUserId: createdByUserId ?? undefined,
      title,
      agentId: resolvedAgentId ?? undefined,
      agentName: resolvedAgentName,
      runtimeId: resolvedRuntimeId ?? undefined,
      messages: [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    } satisfies TaskSession;
  });

  const task = await hydrateTaskById(taskId);
  if (!task) {
    throw new Error("Task not found");
  }

  return { session: createdSession, task };
}

export async function deleteEmptyTaskSessionRecord(
  sessionId: string
): Promise<{ deleted: boolean; taskId?: string }> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: taskSessions.id,
        taskId: taskSessions.taskId,
        title: taskSessions.title,
      })
      .from(taskSessions)
      .where(eq(taskSessions.id, sessionId))
      .limit(1);

    if (!existing) {
      return { deleted: false };
    }

    const [msgRow] = await tx
      .select({ id: taskSessionMessages.id })
      .from(taskSessionMessages)
      .where(eq(taskSessionMessages.sessionId, sessionId))
      .limit(1);

    if (msgRow) {
      return { deleted: false };
    }

    await tx.delete(taskSessions).where(eq(taskSessions.id, sessionId));
    await tx
      .delete(taskActivities)
      .where(
        and(
          eq(taskActivities.taskId, existing.taskId),
          eq(taskActivities.action, "session_created"),
          eq(taskActivities.summary, `创建了私聊执行${existing.title}`)
        )
      );

    return { deleted: true, taskId: existing.taskId };
  });
}

export async function softDeleteTaskSessionRecord(
  sessionId: string
): Promise<{ deleted: boolean; workspaceId?: string; taskId?: string }> {
  const now = new Date();
  const [updated] = await db
    .update(taskSessions)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(taskSessions.id, sessionId), isNull(taskSessions.deletedAt)))
    .returning({
      id: taskSessions.id,
      workspaceId: taskSessions.workspaceId,
      taskId: taskSessions.taskId,
    });
  if (!updated) return { deleted: false };
  return { deleted: true, workspaceId: updated.workspaceId, taskId: updated.taskId };
}

export async function getTaskSessionWithTask(
  sessionId: string
): Promise<{ session: TaskSession; task: TaskItem } | null> {
  const [sessionRow] = await db
    .select()
    .from(taskSessions)
    .where(and(eq(taskSessions.id, sessionId), isNull(taskSessions.deletedAt)))
    .limit(1);
  if (!sessionRow) return null;

  const [msgRows, task] = await Promise.all([
    db
      .select()
      .from(taskSessionMessages)
      .where(eq(taskSessionMessages.sessionId, sessionId))
      .orderBy(asc(taskSessionMessages.createdAt)),
    hydrateTaskById(sessionRow.taskId),
  ]);
  if (!task) return null;

  const inferredOwner =
    sessionRow.createdByUserId ??
    msgRows.find((msg) => msg.senderKind === "human")?.senderId ??
    undefined;

  return {
    session: {
      id: sessionRow.id,
      taskId: sessionRow.taskId,
      workspaceId: sessionRow.workspaceId,
      createdByUserId: inferredOwner,
      title: sessionRow.title,
      agentId: sessionRow.agentId ?? undefined,
      agentName: sessionRow.agentName,
      modelLabel: sessionRow.modelLabel ?? undefined,
      runtimeId: sessionRow.runtimeId ?? undefined,
      externalSessionId: sessionRow.externalSessionId ?? undefined,
      messages: msgRows.map((msg) => ({
        id: msg.id,
        roomId: sessionId,
        senderId: msg.senderId,
        senderName: msg.senderName,
        senderHandle: msg.senderHandle,
        senderKind: msg.senderKind as MemberKind,
        content: msg.content,
        thinking: msg.thinking ?? undefined,
        mentions: msg.mentions ?? undefined,
        attachments: msg.attachments ?? undefined,
        toolCalls: msg.toolCalls ?? undefined,
        modelLabel: msg.modelLabel ?? undefined,
        createdAt: toIso(msg.createdAt),
      })),
      createdAt: toIso(sessionRow.createdAt),
      updatedAt: toIso(sessionRow.updatedAt),
    },
    task,
  };
}

export async function appendTaskSessionMessage(
  sessionId: string,
  message: Omit<ChatMessageItem, "id" | "roomId" | "createdAt"> & {
    id?: string;
    createdAt?: string;
  }
): Promise<ChatMessageItem> {
  const [sessionRow] = await db
    .select()
    .from(taskSessions)
    .where(and(eq(taskSessions.id, sessionId), isNull(taskSessions.deletedAt)))
    .limit(1);
  if (!sessionRow) {
    throw new Error("Task session not found");
  }

  const now = message.createdAt ? new Date(message.createdAt) : new Date();
  const id = message.id ?? `tmsg-${randomUUID().slice(0, 8)}`;

  await db.transaction(async (tx) => {
    await tx.insert(taskSessionMessages).values({
      id,
      sessionId,
      senderId: message.senderId,
      senderName: message.senderName,
      senderHandle: message.senderHandle,
      senderKind: message.senderKind,
      content: message.content,
      thinking: message.thinking ?? null,
      mentions: message.mentions ?? null,
      attachments:
        message.attachments && message.attachments.length > 0 ? message.attachments : null,
      toolCalls: message.toolCalls ?? null,
      modelLabel: message.modelLabel ?? null,
      createdAt: now,
    });

    await tx
      .update(taskSessions)
      .set({
        modelLabel: message.modelLabel ?? sessionRow.modelLabel,
        updatedAt: now,
      })
      .where(eq(taskSessions.id, sessionId));

    await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, sessionRow.taskId));
  });

  return {
    id,
    roomId: sessionId,
    senderId: message.senderId,
    senderName: message.senderName,
    senderHandle: message.senderHandle,
    senderKind: message.senderKind,
    content: message.content,
    thinking: message.thinking,
    mentions: message.mentions,
    attachments: message.attachments,
    toolCalls: message.toolCalls,
    modelLabel: message.modelLabel,
    createdAt: now.toISOString(),
  };
}

export async function addTaskAssetRecord(
  taskId: string,
  input: {
    sessionId?: string;
    kind: TaskAssetKind;
    title: string;
    pathOrUrl?: string;
    content?: string;
    sourceTool?: string;
    actor?: TaskActor;
  }
): Promise<{ task: TaskItem; asset: TaskAsset }> {
  const now = new Date();
  const actor = resolveActor(input.actor);

  const savedAsset = await db.transaction(async (tx) => {
    const [existingTask] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!existingTask) {
      throw new Error("Task not found");
    }

    if (input.kind === "file" && input.pathOrUrl?.trim()) {
      const normalizedPath = input.pathOrUrl.trim();
      const [dup] = await tx
        .select()
        .from(taskAssets)
        .where(
          and(
            eq(taskAssets.taskId, taskId),
            eq(taskAssets.kind, "file"),
            eq(taskAssets.pathOrUrl, normalizedPath)
          )
        )
        .limit(1);

      if (dup) {
        await tx
          .update(taskAssets)
          .set({
            sessionId: input.sessionId ?? dup.sessionId,
            sourceTool: input.sourceTool ?? dup.sourceTool,
            createdAt: now,
          })
          .where(eq(taskAssets.id, dup.id));
        await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, taskId));
        return {
          id: dup.id,
          taskId,
          sessionId: input.sessionId ?? dup.sessionId ?? undefined,
          kind: "file" as const,
          title: dup.title,
          pathOrUrl: normalizedPath,
          content: dup.content ?? undefined,
          sourceTool: input.sourceTool ?? dup.sourceTool ?? undefined,
          createdAt: now.toISOString(),
        };
      }
    }

    const assetId = `asset-${randomUUID().slice(0, 8)}`;
    const title = input.title.trim();

    await tx.insert(taskAssets).values({
      id: assetId,
      taskId,
      sessionId: input.sessionId ?? null,
      kind: input.kind,
      title,
      pathOrUrl: input.pathOrUrl?.trim() || null,
      content: input.content?.trim() || null,
      sourceTool: input.sourceTool ?? null,
      createdAt: now,
    });

    await tx.insert(taskActivities).values({
      id: `act-${randomUUID().slice(0, 8)}`,
      taskId,
      actorName: input.sourceTool ? "Kova" : actor.name,
      actorInitial: input.sourceTool ? "Pi" : actor.initial,
      action: "asset_added",
      summary: `记录了资产「${title}」`,
      createdAt: now,
    });

    await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, taskId));

    return {
      id: assetId,
      taskId,
      sessionId: input.sessionId,
      kind: input.kind,
      title,
      pathOrUrl: input.pathOrUrl?.trim() || undefined,
      content: input.content?.trim() || undefined,
      sourceTool: input.sourceTool,
      createdAt: now.toISOString(),
    };
  });

  const task = await hydrateTaskById(taskId);
  if (!task) {
    throw new Error("Task not found");
  }

  return { task, asset: savedAsset };
}

export async function deleteTaskAssetRecord(taskId: string, assetId: string): Promise<TaskItem> {
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .delete(taskAssets)
      .where(and(eq(taskAssets.id, assetId), eq(taskAssets.taskId, taskId)));
    await tx.update(tasks).set({ updatedAt: now }).where(eq(tasks.id, taskId));
  });

  const task = await hydrateTaskById(taskId);
  if (!task) {
    throw new Error("Task not found");
  }
  return task;
}

export async function deleteTaskRecord(taskId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const childSessions = await tx
      .select({ id: taskSessions.id })
      .from(taskSessions)
      .where(eq(taskSessions.taskId, taskId));

    const sessionKeys = childSessions.map((s) => makeTaskSessionScopeKey(s.id));
    if (sessionKeys.length > 0) {
      await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, sessionKeys));
    }

    const deleted = await tx.delete(tasks).where(eq(tasks.id, taskId)).returning({ id: tasks.id });
    if (deleted.length === 0) {
      throw new Error("Task not found");
    }
  });
}
