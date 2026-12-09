import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agentChatMessages, agentChatSessions, agents, users } from "@/db/schema";
import type { AgentShareStatus, MessageAttachment, WorkspaceRole } from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type {
  AgentChatMessageItem,
  AgentChatSession,
  CustomAgentItem,
  MemberKind,
  ToolCallTrace,
} from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

const VALID_TONES = new Set(["neutral", "blue", "violet", "emerald", "amber"]);

function normalizeShareStatus(
  raw: string | null | undefined,
  createdByUserId: string | null | undefined
): AgentShareStatus {
  if (!createdByUserId) return "approved";
  if (raw === "pending" || raw === "approved" || raw === "rejected") return raw;
  return "private";
}

function mapAgentRow(
  row: typeof agents.$inferSelect,
  createdByName?: string | null
): CustomAgentItem {
  const tone = VALID_TONES.has(row.avatarTone)
    ? (row.avatarTone as CustomAgentItem["avatarTone"])
    : "violet";
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdByUserId: row.createdByUserId ?? undefined,
    createdByName: createdByName ?? undefined,
    shareStatus: normalizeShareStatus(row.shareStatus, row.createdByUserId),
    shareRequestedAt: row.shareRequestedAt ? toIso(row.shareRequestedAt) : undefined,
    shareReviewedByUserId: row.shareReviewedByUserId ?? undefined,
    shareReviewedAt: row.shareReviewedAt ? toIso(row.shareReviewedAt) : undefined,
    shareRejectReason: row.shareRejectReason ?? undefined,
    handle: row.handle,
    name: row.name,
    role: row.role ?? undefined,
    systemPrompt: row.systemPrompt ?? undefined,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    avatarText: row.avatarText,
    avatarTone: tone,
    createdAt: toIso(row.createdAt),
  };
}

const AGENT_CHAT_PLACEHOLDER_TITLE_RE = /^(新对话|历史对话|会话 #\d+)$/;

export function deriveAgentChatSessionTitle(content: string, fallback = "新对话"): string {
  const singleLine = content.replace(/\s+/g, " ").trim();
  if (!singleLine) return fallback;
  return singleLine.length > 28 ? `${singleLine.slice(0, 28)}…` : singleLine;
}

function mapAgentChatSessionRow(
  row: typeof agentChatSessions.$inferSelect,
  messages: AgentChatMessageItem[] = []
): AgentChatSession {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    targetKey: row.targetKey,
    title: row.title,
    workingDirectory: row.workingDirectory ?? undefined,
    messages,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

function mapAgentChatMessageRow(row: typeof agentChatMessages.$inferSelect): AgentChatMessageItem {
  return {
    id: row.id,
    sessionId: row.sessionId ?? undefined,
    workspaceId: row.workspaceId,
    targetKey: row.targetKey,
    senderId: row.senderId,
    senderName: row.senderName,
    senderHandle: row.senderHandle,
    senderKind: row.senderKind as MemberKind,
    content: row.content,
    thinking: row.thinking ?? undefined,
    attachments: row.attachments ?? undefined,
    toolCalls: row.toolCalls ?? undefined,
    modelLabel: row.modelLabel ?? undefined,
    createdAt: toIso(row.createdAt),
  };
}

export async function listCustomAgents(
  workspaceIds: string[],
  options?: { userId?: string; rolesByWorkspace?: Record<string, WorkspaceRole> }
): Promise<CustomAgentItem[]> {
  if (workspaceIds.length === 0) return [];
  const rows = await db
    .select({
      agent: agents,
      creatorName: users.name,
    })
    .from(agents)
    .leftJoin(users, eq(agents.createdByUserId, users.id))
    .where(and(inArray(agents.workspaceId, workspaceIds), eq(agents.isDefault, false)))
    .orderBy(asc(agents.createdAt));

  const mapped = rows.map(({ agent, creatorName }) => mapAgentRow(agent, creatorName));
  if (!options?.userId) {
    return mapped;
  }

  const viewerId = options.userId;
  const roles = options.rolesByWorkspace ?? {};
  return mapped.filter((agent) => {
    if (agent.shareStatus === "approved") return true;
    if (agent.createdByUserId === viewerId) return true;
    const role = roles[agent.workspaceId];
    const isAdmin = role === "owner" || role === "admin";
    return isAdmin && agent.shareStatus === "pending";
  });
}

export async function getAgentRecord(agentId: string): Promise<CustomAgentItem | null> {
  const [row] = await db
    .select({
      agent: agents,
      creatorName: users.name,
    })
    .from(agents)
    .leftJoin(users, eq(agents.createdByUserId, users.id))
    .where(eq(agents.id, agentId))
    .limit(1);
  return row ? mapAgentRow(row.agent, row.creatorName) : null;
}

export async function createCustomAgentRecord(input: {
  workspaceId: string;
  createdByUserId?: string;
  shareStatus?: AgentShareStatus;
  name: string;
  handle: string;
  role?: string;
  systemPrompt?: string;
  avatarText?: string;
  avatarTone?: CustomAgentItem["avatarTone"];
}): Promise<CustomAgentItem> {
  const id = `agent-${randomUUID().slice(0, 12)}`;
  const cleanName = input.name.trim();
  const cleanHandle = input.handle
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 26);
  const baseHandle = cleanHandle || `agent-${id.slice(-6)}`;

  const existingRows = await db
    .select({ handle: agents.handle })
    .from(agents)
    .where(eq(agents.workspaceId, input.workspaceId));
  const existingHandles = new Set(existingRows.map((r) => r.handle.toLowerCase()));
  let finalHandle = baseHandle;
  let suffix = 2;
  while (existingHandles.has(finalHandle.toLowerCase())) {
    finalHandle = `${baseHandle}-${suffix}`;
    suffix += 1;
  }

  const avatarText = (input.avatarText?.trim() || cleanName.slice(0, 2) || "AI").slice(0, 2);
  const avatarTone =
    input.avatarTone && VALID_TONES.has(input.avatarTone) ? input.avatarTone : "violet";
  const shareStatus: AgentShareStatus = input.shareStatus ?? "private";
  const now = new Date();

  const [inserted] = await db
    .insert(agents)
    .values({
      id,
      workspaceId: input.workspaceId,
      createdByUserId: input.createdByUserId ?? null,
      shareStatus,
      ...(shareStatus === "approved" && input.createdByUserId
        ? {
            shareReviewedByUserId: input.createdByUserId,
            shareReviewedAt: now,
          }
        : {}),
      handle: finalHandle,
      name: cleanName,
      role: input.role?.trim() || null,
      systemPrompt: input.systemPrompt?.trim() || null,
      avatarText,
      avatarTone,
      isDefault: false,
      createdAt: now,
    })
    .returning();

  const creatorRow = input.createdByUserId
    ? await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, input.createdByUserId))
        .limit(1)
    : [];

  return mapAgentRow(inserted, creatorRow[0]?.name);
}

export async function updateCustomAgentRecord(
  agentId: string,
  patch: {
    name?: string;
    role?: string | null;
    systemPrompt?: string | null;
    avatarText?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }
): Promise<CustomAgentItem | null> {
  const [existing] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)))
    .limit(1);
  if (!existing) return null;

  const updates: Partial<typeof agents.$inferInsert> = {};
  if (patch.name !== undefined && patch.name.trim()) {
    updates.name = patch.name.trim();
  }
  if (patch.role !== undefined) {
    updates.role = patch.role?.trim() || null;
  }
  if (patch.systemPrompt !== undefined) {
    updates.systemPrompt = patch.systemPrompt?.trim() || null;
  }
  if (patch.avatarText !== undefined && patch.avatarText.trim()) {
    updates.avatarText = patch.avatarText.trim().slice(0, 2);
  }
  if (patch.avatarTone !== undefined && VALID_TONES.has(patch.avatarTone)) {
    updates.avatarTone = patch.avatarTone;
  }

  if (Object.keys(updates).length > 0) {
    await db.update(agents).set(updates).where(eq(agents.id, agentId));
  }
  return getAgentRecord(agentId);
}

export async function updateCustomAgentShareState(
  agentId: string,
  patch: {
    shareStatus: AgentShareStatus;
    shareRequestedAt?: Date | null;
    shareReviewedByUserId?: string | null;
    shareReviewedAt?: Date | null;
    shareRejectReason?: string | null;
  }
): Promise<CustomAgentItem | null> {
  await db
    .update(agents)
    .set({
      shareStatus: patch.shareStatus,
      ...(patch.shareRequestedAt !== undefined ? { shareRequestedAt: patch.shareRequestedAt } : {}),
      ...(patch.shareReviewedByUserId !== undefined
        ? { shareReviewedByUserId: patch.shareReviewedByUserId }
        : {}),
      ...(patch.shareReviewedAt !== undefined ? { shareReviewedAt: patch.shareReviewedAt } : {}),
      ...(patch.shareRejectReason !== undefined
        ? { shareRejectReason: patch.shareRejectReason }
        : {}),
    })
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)));

  return getAgentRecord(agentId);
}

export async function deleteCustomAgentRecord(agentId: string): Promise<boolean> {
  const deleted = await db
    .delete(agents)
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)))
    .returning({ id: agents.id });
  return deleted.length > 0;
}

export interface AgentChatSessionMeta {
  id: string;
  workspaceId: string;
  userId: string;
  targetKey: string;
  title: string;
  workingDirectory?: string;
  createdAt: string;
  updatedAt: string;
}

export async function getAgentChatSessionMeta(
  sessionId: string,
  options?: { includeDeleted?: boolean }
): Promise<AgentChatSessionMeta | null> {
  const cleanId = sessionId.trim();
  if (!cleanId) return null;
  const [row] = await db
    .select()
    .from(agentChatSessions)
    .where(
      options?.includeDeleted
        ? eq(agentChatSessions.id, cleanId)
        : and(eq(agentChatSessions.id, cleanId), isNull(agentChatSessions.deletedAt))
    )
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    targetKey: row.targetKey,
    title: row.title,
    workingDirectory: row.workingDirectory ?? undefined,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

async function backfillOrphanAgentChatMessages(
  userId: string,
  workspaceIds: string[],
  targetKeyFilter?: string
): Promise<void> {
  if (workspaceIds.length === 0) return;
  const normalizedUserId = userId || DEFAULT_LOCAL_USER_ID;

  const conditions = [
    eq(agentChatMessages.userId, normalizedUserId),
    inArray(agentChatMessages.workspaceId, workspaceIds),
    isNull(agentChatMessages.sessionId),
  ];
  if (targetKeyFilter) {
    conditions.push(eq(agentChatMessages.targetKey, targetKeyFilter));
  }

  const orphans = await db
    .select()
    .from(agentChatMessages)
    .where(and(...conditions))
    .orderBy(asc(agentChatMessages.createdAt));

  if (orphans.length === 0) return;

  const grouped = new Map<string, (typeof orphans)[number][]>();
  for (const row of orphans) {
    const key = `${row.workspaceId}\0${row.targetKey}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(row);
    grouped.set(key, bucket);
  }

  for (const group of grouped.values()) {
    const first = group[0];
    const last = group[group.length - 1];
    const firstHuman = group.find((m) => m.senderKind === "human" && m.content.trim());
    const title = firstHuman
      ? deriveAgentChatSessionTitle(firstHuman.content, "历史对话")
      : "历史对话";

    const [existingLatest] = await db
      .select()
      .from(agentChatSessions)
      .where(
        and(
          eq(agentChatSessions.workspaceId, first.workspaceId),
          eq(agentChatSessions.userId, normalizedUserId),
          eq(agentChatSessions.targetKey, first.targetKey),
          isNull(agentChatSessions.deletedAt)
        )
      )
      .orderBy(desc(agentChatSessions.updatedAt))
      .limit(1);

    let targetSessionId = existingLatest?.id;
    if (!targetSessionId) {
      targetSessionId = `acs-${randomUUID().slice(0, 8)}`;
      await db.insert(agentChatSessions).values({
        id: targetSessionId,
        workspaceId: first.workspaceId,
        userId: normalizedUserId,
        targetKey: first.targetKey,
        title,
        createdAt: first.createdAt,
        updatedAt: last.createdAt,
      });
    }

    await db
      .update(agentChatMessages)
      .set({ sessionId: targetSessionId })
      .where(
        inArray(
          agentChatMessages.id,
          group.map((m) => m.id)
        )
      );
  }
}

export async function listAllAgentChatSessions(
  userId: string,
  workspaceIds: string[]
): Promise<AgentChatSession[]> {
  if (workspaceIds.length === 0) return [];
  const normalizedUserId = userId || DEFAULT_LOCAL_USER_ID;

  await backfillOrphanAgentChatMessages(normalizedUserId, workspaceIds);

  const sessionRows = await db
    .select()
    .from(agentChatSessions)
    .where(
      and(
        eq(agentChatSessions.userId, normalizedUserId),
        inArray(agentChatSessions.workspaceId, workspaceIds),
        isNull(agentChatSessions.deletedAt)
      )
    )
    .orderBy(desc(agentChatSessions.updatedAt));

  if (sessionRows.length === 0) return [];

  const sessionIds = sessionRows.map((row) => row.id);
  const messageRows = await db
    .select()
    .from(agentChatMessages)
    .where(inArray(agentChatMessages.sessionId, sessionIds))
    .orderBy(asc(agentChatMessages.createdAt));

  const messagesBySession = new Map<string, AgentChatMessageItem[]>();
  for (const msg of messageRows) {
    if (!msg.sessionId) continue;
    const list = messagesBySession.get(msg.sessionId) ?? [];
    list.push(mapAgentChatMessageRow(msg));
    messagesBySession.set(msg.sessionId, list);
  }

  return sessionRows.map((row) => mapAgentChatSessionRow(row, messagesBySession.get(row.id) ?? []));
}

export async function createOrReuseEmptyAgentChatSession(input: {
  workspaceId: string;
  userId: string;
  targetKey: string;
  title?: string;
  workingDirectory?: string | null;
  forceNew?: boolean;
}): Promise<{ session: AgentChatSession; created: boolean }> {
  const normalizedUserId = input.userId || DEFAULT_LOCAL_USER_ID;
  await backfillOrphanAgentChatMessages(normalizedUserId, [input.workspaceId], input.targetKey);

  if (!input.forceNew) {
    const existingRows = await db
      .select()
      .from(agentChatSessions)
      .where(
        and(
          eq(agentChatSessions.workspaceId, input.workspaceId),
          eq(agentChatSessions.userId, normalizedUserId),
          eq(agentChatSessions.targetKey, input.targetKey),
          isNull(agentChatSessions.deletedAt)
        )
      )
      .orderBy(desc(agentChatSessions.updatedAt));

    const latest = existingRows[0];
    if (latest) {
      const latestMsgs = await db
        .select({ id: agentChatMessages.id })
        .from(agentChatMessages)
        .where(eq(agentChatMessages.sessionId, latest.id))
        .limit(1);
      if (latestMsgs.length === 0) {
        const now = new Date();
        const updates: Partial<typeof agentChatSessions.$inferInsert> = { updatedAt: now };
        if (input.workingDirectory !== undefined) {
          updates.workingDirectory = input.workingDirectory?.trim() || null;
        }
        const [touched] = await db
          .update(agentChatSessions)
          .set(updates)
          .where(eq(agentChatSessions.id, latest.id))
          .returning();
        return {
          session: mapAgentChatSessionRow(touched ?? latest, []),
          created: false,
        };
      }
    }
  }

  const now = new Date();
  const id = `acs-${randomUUID().slice(0, 8)}`;
  const [inserted] = await db
    .insert(agentChatSessions)
    .values({
      id,
      workspaceId: input.workspaceId,
      userId: normalizedUserId,
      targetKey: input.targetKey,
      title: input.title?.trim() || "新对话",
      workingDirectory: input.workingDirectory?.trim() || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return {
    session: mapAgentChatSessionRow(inserted, []),
    created: true,
  };
}

export async function updateAgentChatSessionWorkingDirectoryRecord(input: {
  sessionId: string;
  workspaceId: string;
  userId: string;
  workingDirectory: string | null;
  requireEmpty?: boolean;
}): Promise<{ session: AgentChatSession; conflict?: boolean } | null> {
  const normalizedUserId = input.userId || DEFAULT_LOCAL_USER_ID;
  const [existing] = await db
    .select()
    .from(agentChatSessions)
    .where(
      and(
        eq(agentChatSessions.id, input.sessionId.trim()),
        eq(agentChatSessions.workspaceId, input.workspaceId),
        eq(agentChatSessions.userId, normalizedUserId),
        isNull(agentChatSessions.deletedAt)
      )
    )
    .limit(1);
  if (!existing) return null;

  const existingMsgs = await db
    .select()
    .from(agentChatMessages)
    .where(eq(agentChatMessages.sessionId, existing.id))
    .orderBy(asc(agentChatMessages.createdAt));

  if (input.requireEmpty && existingMsgs.length > 0) {
    return {
      session: mapAgentChatSessionRow(existing, existingMsgs.map(mapAgentChatMessageRow)),
      conflict: true,
    };
  }

  const [updated] = await db
    .update(agentChatSessions)
    .set({
      workingDirectory: input.workingDirectory?.trim() || null,
      updatedAt: new Date(),
    })
    .where(eq(agentChatSessions.id, existing.id))
    .returning();

  return {
    session: mapAgentChatSessionRow(updated ?? existing, existingMsgs.map(mapAgentChatMessageRow)),
  };
}

export async function ensureAgentChatSessionForMessage(input: {
  workspaceId: string;
  userId: string;
  targetKey: string;
  sessionId?: string;
  initialContent?: string;
}): Promise<{
  session: AgentChatSession;
  created: boolean;
  updatedTitle: boolean;
}> {
  const normalizedUserId = input.userId || DEFAULT_LOCAL_USER_ID;
  await backfillOrphanAgentChatMessages(normalizedUserId, [input.workspaceId], input.targetKey);

  let targetRow: typeof agentChatSessions.$inferSelect | undefined;
  let created = false;

  if (input.sessionId?.trim()) {
    const [found] = await db
      .select()
      .from(agentChatSessions)
      .where(
        and(
          eq(agentChatSessions.id, input.sessionId.trim()),
          eq(agentChatSessions.workspaceId, input.workspaceId),
          eq(agentChatSessions.userId, normalizedUserId),
          eq(agentChatSessions.targetKey, input.targetKey),
          isNull(agentChatSessions.deletedAt)
        )
      )
      .limit(1);
    if (!found) {
      throw new Error("指定的智能体会话不存在或无权访问");
    }
    targetRow = found;
  } else {
    const [latest] = await db
      .select()
      .from(agentChatSessions)
      .where(
        and(
          eq(agentChatSessions.workspaceId, input.workspaceId),
          eq(agentChatSessions.userId, normalizedUserId),
          eq(agentChatSessions.targetKey, input.targetKey),
          isNull(agentChatSessions.deletedAt)
        )
      )
      .orderBy(desc(agentChatSessions.updatedAt))
      .limit(1);
    targetRow = latest;
  }

  const derivedTitle = input.initialContent
    ? deriveAgentChatSessionTitle(input.initialContent)
    : "新对话";

  if (!targetRow) {
    const now = new Date();
    const id = `acs-${randomUUID().slice(0, 8)}`;
    const [inserted] = await db
      .insert(agentChatSessions)
      .values({
        id,
        workspaceId: input.workspaceId,
        userId: normalizedUserId,
        targetKey: input.targetKey,
        title: derivedTitle,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    targetRow = inserted;
    created = true;
  }

  const msgRows = await db
    .select()
    .from(agentChatMessages)
    .where(eq(agentChatMessages.sessionId, targetRow.id))
    .orderBy(asc(agentChatMessages.createdAt));

  let updatedTitle = false;
  if (
    !created &&
    msgRows.length === 0 &&
    input.initialContent?.trim() &&
    AGENT_CHAT_PLACEHOLDER_TITLE_RE.test(targetRow.title)
  ) {
    const [renamed] = await db
      .update(agentChatSessions)
      .set({ title: derivedTitle, updatedAt: new Date() })
      .where(eq(agentChatSessions.id, targetRow.id))
      .returning();
    if (renamed) {
      targetRow = renamed;
      updatedTitle = true;
    }
  }

  return {
    session: mapAgentChatSessionRow(targetRow, msgRows.map(mapAgentChatMessageRow)),
    created,
    updatedTitle,
  };
}

export async function listAgentChatMessages(
  workspaceId: string,
  userId: string,
  targetKey: string,
  sessionId?: string
): Promise<AgentChatMessageItem[]> {
  const normalizedUserId = userId || DEFAULT_LOCAL_USER_ID;
  await backfillOrphanAgentChatMessages(normalizedUserId, [workspaceId], targetKey);
  const rows = await db
    .select()
    .from(agentChatMessages)
    .where(
      and(
        eq(agentChatMessages.workspaceId, workspaceId),
        eq(agentChatMessages.userId, normalizedUserId),
        eq(agentChatMessages.targetKey, targetKey),
        ...(sessionId ? [eq(agentChatMessages.sessionId, sessionId)] : [])
      )
    )
    .orderBy(asc(agentChatMessages.createdAt));

  return rows.map(mapAgentChatMessageRow);
}

export async function listAllAgentChatMessagesByTarget(
  userId: string,
  workspaceIds: string[]
): Promise<Record<string, AgentChatMessageItem[]>> {
  const sessions = await listAllAgentChatSessions(userId, workspaceIds);
  const grouped: Record<string, AgentChatMessageItem[]> = {};
  for (const session of sessions) {
    // Keep the most recent session's messages keyed by targetKey for legacy consumers.
    if (!grouped[session.targetKey]) {
      grouped[session.targetKey] = session.messages;
    }
  }
  return grouped;
}

export async function appendAgentChatMessage(input: {
  sessionId?: string;
  workspaceId: string;
  userId?: string;
  targetKey: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  modelLabel?: string;
}): Promise<AgentChatMessageItem> {
  const id = `acm-${randomUUID().slice(0, 12)}`;
  const now = new Date();
  const normalizedUserId = input.userId || DEFAULT_LOCAL_USER_ID;

  let resolvedSessionId = input.sessionId?.trim();
  if (!resolvedSessionId) {
    const ensured = await ensureAgentChatSessionForMessage({
      workspaceId: input.workspaceId,
      userId: normalizedUserId,
      targetKey: input.targetKey,
      initialContent: input.senderKind === "human" ? input.content : undefined,
    });
    resolvedSessionId = ensured.session.id;
  }

  const [inserted] = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(agentChatMessages)
      .values({
        id,
        sessionId: resolvedSessionId,
        workspaceId: input.workspaceId,
        userId: normalizedUserId,
        targetKey: input.targetKey,
        senderId: input.senderId,
        senderName: input.senderName,
        senderHandle: input.senderHandle,
        senderKind: input.senderKind,
        content: input.content,
        thinking: input.thinking ?? null,
        attachments: input.attachments ?? null,
        toolCalls: input.toolCalls ?? null,
        modelLabel: input.modelLabel ?? null,
        createdAt: now,
      })
      .returning();

    await tx
      .update(agentChatSessions)
      .set({ updatedAt: now })
      .where(eq(agentChatSessions.id, resolvedSessionId));

    return rows;
  });

  return mapAgentChatMessageRow(inserted);
}

export async function resetAgentChatConversation(
  workspaceId: string,
  userId: string,
  targetKey: string,
  sessionId?: string
): Promise<string | null> {
  const normalizedUserId = userId || DEFAULT_LOCAL_USER_ID;
  await backfillOrphanAgentChatMessages(normalizedUserId, [workspaceId], targetKey);

  let resolvedSessionId = sessionId?.trim() || null;
  if (!resolvedSessionId) {
    const [latest] = await db
      .select({ id: agentChatSessions.id })
      .from(agentChatSessions)
      .where(
        and(
          eq(agentChatSessions.workspaceId, workspaceId),
          eq(agentChatSessions.userId, normalizedUserId),
          eq(agentChatSessions.targetKey, targetKey),
          isNull(agentChatSessions.deletedAt)
        )
      )
      .orderBy(desc(agentChatSessions.updatedAt))
      .limit(1);
    resolvedSessionId = latest?.id ?? null;
  }

  if (resolvedSessionId) {
    await db
      .delete(agentChatMessages)
      .where(
        and(
          eq(agentChatMessages.workspaceId, workspaceId),
          eq(agentChatMessages.userId, normalizedUserId),
          eq(agentChatMessages.sessionId, resolvedSessionId)
        )
      );
    await db
      .update(agentChatSessions)
      .set({ title: "新对话", updatedAt: new Date() })
      .where(eq(agentChatSessions.id, resolvedSessionId));
    return resolvedSessionId;
  }

  await db
    .delete(agentChatMessages)
    .where(
      and(
        eq(agentChatMessages.workspaceId, workspaceId),
        eq(agentChatMessages.userId, normalizedUserId),
        eq(agentChatMessages.targetKey, targetKey)
      )
    );
  return null;
}

export async function softDeleteAgentChatSessionRecord(sessionId: string): Promise<{
  deleted: boolean;
  workspaceId?: string;
  userId?: string;
  targetKey?: string;
}> {
  const now = new Date();
  const [updated] = await db
    .update(agentChatSessions)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(agentChatSessions.id, sessionId), isNull(agentChatSessions.deletedAt)))
    .returning({
      id: agentChatSessions.id,
      workspaceId: agentChatSessions.workspaceId,
      userId: agentChatSessions.userId,
      targetKey: agentChatSessions.targetKey,
    });
  if (!updated) return { deleted: false };
  return {
    deleted: true,
    workspaceId: updated.workspaceId,
    userId: updated.userId,
    targetKey: updated.targetKey,
  };
}
